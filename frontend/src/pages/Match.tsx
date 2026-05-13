import { useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import {
  Users, ChevronLeft,
  X, Check, Send, Shuffle, Settings2, MoreHorizontal,
} from "lucide-react";
import Layout from "@/components/Layout";
import { supabase } from "@/lib/supabase";
import { useUser } from "@/context/UserContext";
import { toast } from "@/hooks/use-toast";
import { createNotification } from "@/api/notifications";
import { getDefaultIntroMessage } from "@/lib/introPrefs";

/*
  ══════════════════════════════════════════════════════════════════
  SQL — run once in Supabase SQL editor:

  -- 1. Add building column to match_profiles
  ALTER TABLE match_profiles ADD COLUMN IF NOT EXISTS building text;

  -- 2. Create match_interactions table
  CREATE TABLE IF NOT EXISTS match_interactions (
    user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    target_id  uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    action     text NOT NULL CHECK (action IN ('sent_intro', 'skipped')),
    created_at timestamptz DEFAULT now(),
    PRIMARY KEY (user_id, target_id)
  );
  ALTER TABLE match_interactions ENABLE ROW LEVEL SECURITY;
  CREATE POLICY "mi_select" ON match_interactions FOR SELECT USING (auth.uid() = user_id);
  CREATE POLICY "mi_insert" ON match_interactions FOR INSERT WITH CHECK (auth.uid() = user_id);
  CREATE POLICY "mi_update" ON match_interactions FOR UPDATE USING (auth.uid() = user_id);

  NOTIFY pgrst, 'reload schema';
  ══════════════════════════════════════════════════════════════════
*/

// ── Skill categories ──────────────────────────────────────────────────────────
const SKILL_CATS: Record<string, string[]> = {
  Engineering: ["Frontend", "Backend", "Full Stack", "Mobile Dev", "AI / ML", "Data"],
  Design:      ["UI Design", "UX Design", "Graphic Design", "Branding", "Video Editing"],
  Product:     ["Product Management", "Product Strategy", "UX Research"],
  Business:    ["Marketing", "Sales", "Growth", "Operations"],
};

const MAX_SKILLS = 5;

// ── Option lists ──────────────────────────────────────────────────────────────
const COMMITMENT     = ["Exploring", "Part-time", "Full-time"] as const;
const EXPERIENCE     = ["Beginner", "Intermediate", "Experienced"] as const;
const IDEA_STATUS    = ["I have an idea", "Exploring ideas", "No idea yet"] as const;
const LOC_PREF       = ["Same country", "Open to anywhere"] as const;
const STARTUP_STAGES = ["Idea", "MVP", "Traction", "Scaling", "Not started"] as const;
const EQUITY_PREFS   = ["Open to discuss", "Equal split", "Flexible"] as const;

const FORM_STEPS = [
  { title: "What are you building?",   sub: "Tell potential co-founders what you're working on",                    optional: false },
  { title: "Skills you HAVE",          sub: `Select up to ${MAX_SKILLS} — what you bring to the table`,             optional: false },
  { title: "Skills you NEED",          sub: `Select up to ${MAX_SKILLS} — what you're looking for in a co-founder`, optional: false },
  { title: "Commitment level",         sub: "How much time can you dedicate?",                                       optional: false },
  { title: "Experience level",         sub: "How experienced are you overall?",                                      optional: false },
  { title: "Idea status",              sub: "Where are you in the idea phase?",                                      optional: false },
  { title: "Location preference",      sub: "Who do you want to collaborate with?",                                  optional: false },
  { title: "Startup stage",            sub: "What stage is your project at?",                                        optional: true  },
  { title: "Equity preference",        sub: "What's your equity approach?",                                          optional: true  },
];

// ── Types ─────────────────────────────────────────────────────────────────────
interface MatchData {
  building?:        string; // Match form "What are you building?" — separate from profile "currently building"
  skills_have:      string[];
  skills_need:      string[];
  commitment:       string;
  experience_level: string;
  idea_status:      string;
  location_pref:    string;
  startup_stage?:   string;
  equity_pref?:     string;
}

interface MatchProfile extends MatchData {
  id:        string;
  name:      string;
  username?: string;
  avatar:    string;
  avatarUrl?: string;
  color:     string;
  location?: string;
  bio?:      string;
  // NOTE: no "project" here — that's the profiles table field shown on Discover/Profile.
  // Match card shows "building" from match_profiles instead.
}

// ── Match scoring ─────────────────────────────────────────────────────────────

// Stable deterministic hash of profile ID — no randomness, same order every session.
// A light daily salt is applied only within identical-score groups so the user sees
// slight variety across days without breaking skill-based ordering.
const _DAILY_SALT = new Date().toISOString().slice(0, 10); // "2026-05-05" — changes daily

function _tiebreak(id: string): number {
  const key = id + _DAILY_SALT;
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (Math.imul(31, h) + key.charCodeAt(i)) | 0;
  // Max value is 9 — intentionally smaller than the smallest secondary factor (10)
  // so it can NEVER move a profile across a secondary-factor tier boundary.
  return ((h >>> 0) / 0xffffffff) * 9;
}

function computeScore(me: MatchData, other: MatchProfile): number {
  // ── PRIMARY: how many of MY needs does this profile have? ─────────────────
  // This is the ONLY primary metric. One extra matching skill = +10 000 pts,
  // which can NEVER be overridden by any secondary factor (max combined: 619).
  const primarySkills = me.skills_need.filter(s => other.skills_have.includes(s)).length;
  let sc = primarySkills * 10_000;

  // ── SECONDARY (tiebreak within same primary score) ────────────────────────
  // Complementary fit: how many of their needs do I fulfill? (max 5 × 100 = 500)
  const complementSkills = other.skills_need.filter(s => me.skills_have.includes(s)).length;
  sc += complementSkills * 100;

  // Location preference (max 60) — only affects same-primary-score groups
  const eitherOpen = me.location_pref === "Open to anywhere" || other.location_pref === "Open to anywhere";
  if (eitherOpen) sc += 40;
  if (me.location_pref && me.location_pref === other.location_pref) sc += 20;

  // Equity preference (max 10)
  if (me.equity_pref && other.equity_pref && me.equity_pref === other.equity_pref) sc += 10;

  // ── TIEBREAK: daily-stable shuffle within identical-score groups (max 9) ──
  sc += _tiebreak(other.id);

  return sc;
}

// ── Daily intro limit ─────────────────────────────────────────────────────────
const INTRO_LIMIT = 10;

function initials(name: string) {
  return name.split(" ").map(w => w[0]).slice(0, 2).join("").toUpperCase() || "?";
}

// ── Session position storage (survives tab switches) ──────────────────────────
const SS_IDX = (uid: string) => `prolifier:match:idx:${uid}`;
function ssGetIdx(uid: string): number {
  try { return Math.max(0, parseInt(sessionStorage.getItem(SS_IDX(uid)) || "0", 10)); }
  catch { return 0; }
}
function ssSaveIdx(uid: string, i: number) {
  try { sessionStorage.setItem(SS_IDX(uid), String(i)); } catch {}
}

// ═════════════════════════════════════════════════════════════════════════════
export default function Match() {
  const { user } = useUser();
  const navigate  = useNavigate();

  const [loading,      setLoading]      = useState(true);
  const [myData,       setMyData]       = useState<MatchData | null>(null);
  const [editingPrefs, setEditingPrefs] = useState(false);

  // Match pool
  const [pool,        setPool]        = useState<MatchProfile[]>([]);
  const [ranked,      setRanked]      = useState<MatchProfile[]>([]);
  const [idx,         setIdx]         = useState(0);
  const [hadProfiles, setHadProfiles] = useState(false);

  const [introsToday,  setIntrosToday]  = useState(0);
  const [sendingIntro, setSendingIntro] = useState(false);

  // 3-dot menu + skipped panel + sent panel
  const [menuOpen,          setMenuOpen]          = useState(false);
  const [showSkippedPanel,  setShowSkippedPanel]  = useState(false);
  const [skippedProfiles,   setSkippedProfiles]   = useState<MatchProfile[]>([]);
  const [skippedLoading,         setSkippedLoading]         = useState(false);
  const [sendingSkippedIntroId,  setSendingSkippedIntroId]  = useState<string | null>(null);
  const [showSentPanel,  setShowSentPanel]  = useState(false);
  const [sentProfiles,   setSentProfiles]   = useState<MatchProfile[]>([]);
  const [sentLoading,    setSentLoading]    = useState(false);

  // currentProfile is simple — ranked never contains skipped profiles
  const currentProfile = ranked[idx] ?? null;

  // Persist idx so position survives tab switches (component unmount/remount)
  useEffect(() => {
    if (user) ssSaveIdx(user.id, idx);
  }, [idx, user]);

  // Form state
  const [formStep,       setFormStep]       = useState(0);
  const [formBuilding,   setFormBuilding]   = useState("");
  const [formHave,       setFormHave]       = useState<string[]>([]);
  const [formNeed,       setFormNeed]       = useState<string[]>([]);
  const [formCommitment, setFormCommitment] = useState("");
  const [formExperience, setFormExperience] = useState("");
  const [formIdea,       setFormIdea]       = useState("");
  const [formLocPref,    setFormLocPref]    = useState("");
  const [formStage,      setFormStage]      = useState("");
  const [formEquity,     setFormEquity]     = useState("");
  const [saving,         setSaving]         = useState(false);

  // ── Boot ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!user) return;
    (async () => {
      const { data, error } = await (supabase as any)
        .from("match_profiles").select("*").eq("id", user.id).single();
      if (error && error.code !== "PGRST116") {
        console.error("[Match] boot fetch error:", error);
      }
      if (data) {
        setMyData(data as MatchData);
        await loadPool(data as MatchData);
      }
      setLoading(false);
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // ── Open edit preferences (pre-fill form) ─────────────────────────────────
  const openEditPrefs = () => {
    if (!myData) return;
    setFormBuilding(myData.building || "");
    setFormHave([...myData.skills_have]);
    setFormNeed([...myData.skills_need]);
    setFormCommitment(myData.commitment || "");
    setFormExperience(myData.experience_level || "");
    setFormIdea(myData.idea_status || "");
    setFormLocPref(myData.location_pref || "");
    setFormStage(myData.startup_stage || "");
    setFormEquity(myData.equity_pref || "");
    setFormStep(0);
    setEditingPrefs(true);
  };

  // ── Load match pool ───────────────────────────────────────────────────────
  const loadPool = async (me: MatchData, restoreSession = true) => {
    if (!user) return;

    // Count today's sent intros from DB — source of truth, cannot be manipulated via localStorage
    const todayStart = new Date().toISOString().slice(0, 10) + "T00:00:00.000Z";
    const { count: introCount } = await (supabase as any)
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("sender_id", user.id)
      .eq("media_type", "match_intro")
      .gte("created_at", todayStart);
    setIntrosToday(introCount ?? 0);

    // Fetch all interactions — sent_intro AND skipped are both excluded from the active pool
    const { data: interactions } = await (supabase as any)
      .from("match_interactions")
      .select("target_id, action")
      .eq("user_id", user.id);

    const excludedIds = new Set<string>(); // sent_intro + skipped → both excluded from pool
    for (const row of (interactions || [])) excludedIds.add(row.target_id);

    // Fetch all match_profiles (excluding self + all interacted targets)
    const { data: matchRows, error: matchErr } = await (supabase as any)
      .from("match_profiles")
      .select("id, building, skills_have, skills_need, commitment, experience_level, idea_status, location_pref, startup_stage, equity_pref")
      .neq("id", user.id);

    if (matchErr) console.error("[Match] loadPool match_profiles error:", matchErr);

    // Exclude profiles the user has already interacted with
    const filteredRows = (matchRows || []).filter((r: any) => !excludedIds.has(r.id));
    const matchIds: string[] = filteredRows.map((r: any) => r.id);

    // Fetch profile info (name, avatar, location, bio) — NOT "project", that's Discover's field
    const { data: profilesData } = matchIds.length > 0
      ? await (supabase as any)
          .from("profiles")
          .select("id, name, username, avatar, color, avatar_url, location, bio")
          .in("id", matchIds)
      : { data: [] };

    const profileMap: Record<string, any> = {};
    for (const p of (profilesData || [])) profileMap[p.id] = p;

    const poolProfiles: MatchProfile[] = filteredRows.map((row: any) => {
      const p = profileMap[row.id] || {};
      return {
        id:               row.id,
        name:             p.name       || "User",
        username:         p.username   || undefined,
        avatar:           p.avatar     || "",
        avatarUrl:        p.avatar_url || undefined,
        color:            p.color      || "bg-primary",
        location:         p.location   || undefined,
        bio:              p.bio        || undefined,
        building:         row.building || undefined, // from match_profiles — "what are you building"
        skills_have:      row.skills_have      || [],
        skills_need:      row.skills_need      || [],
        commitment:       row.commitment       || "",
        experience_level: row.experience_level || "",
        idea_status:      row.idea_status      || "",
        location_pref:    row.location_pref    || "",
        startup_stage:    row.startup_stage    || undefined,
        equity_pref:      row.equity_pref      || undefined,
      };
    });

    setPool(poolProfiles);
    if (poolProfiles.length > 0) setHadProfiles(true);

    const savedIdx = restoreSession ? ssGetIdx(user.id) : 0;
    doRank(me, poolProfiles, savedIdx);
  };

  // ── Rank by skill score — deterministic, session-stable ───────────────────
  const doRank = useCallback((me: MatchData, profiles: MatchProfile[], initialIdx = 0) => {
    const scored = profiles.map(p => ({ p, sc: computeScore(me, p) }));
    scored.sort((a, b) => b.sc - a.sc);
    const sorted = scored.map(x => x.p);
    setRanked(sorted);
    setIdx(Math.min(initialIdx, Math.max(0, sorted.length - 1)));
  }, []);

  // ── Save form ─────────────────────────────────────────────────────────────
  const saveForm = async () => {
    if (!user) return;
    setSaving(true);

    const payload: MatchData = {
      building:         formBuilding   || "",
      skills_have:      formHave.slice(0, MAX_SKILLS),
      skills_need:      formNeed.slice(0, MAX_SKILLS),
      commitment:       formCommitment || "",
      experience_level: formExperience || "",
      idea_status:      formIdea       || "",
      location_pref:    formLocPref    || "",
      startup_stage:    formStage      || undefined,
      equity_pref:      formEquity     || undefined,
    };

    const { data: existing } = await (supabase as any)
      .from("match_profiles").select("id").eq("id", user.id).maybeSingle();

    let saveError: any = null;
    if (existing) {
      const { error } = await (supabase as any)
        .from("match_profiles")
        .update({ ...payload, updated_at: new Date().toISOString() })
        .eq("id", user.id);
      saveError = error;
    } else {
      const { error } = await (supabase as any)
        .from("match_profiles")
        .insert({ id: user.id, ...payload });
      saveError = error;
    }

    if (saveError) {
      console.error("[Match] save error:", saveError);
      toast({ title: "Something went wrong. Try again.", variant: "destructive" });
      setSaving(false);
      return;
    }

    setMyData(payload);
    setEditingPrefs(false);
    setFormStep(0);
    if (user) ssSaveIdx(user.id, 0);
    await loadPool(payload, false);
    setSaving(false);
  };

  // ── Skip — writes to DB + removes from pool permanently ──────────────────
  const handleSkip = async () => {
    if (!currentProfile || !user) return;
    await (supabase as any)
      .from("match_interactions")
      .upsert({ user_id: user.id, target_id: currentProfile.id, action: "skipped" }, { onConflict: "user_id,target_id" });
    // Remove from ranked + pool — next profile slides into current idx position
    setRanked(prev => prev.filter(p => p.id !== currentProfile.id));
    setPool(prev => prev.filter(p => p.id !== currentProfile.id));
    // idx stays the same
  };

  // ── Load sent-intro profiles for the panel ────────────────────────────────
  const loadSentProfiles = useCallback(async () => {
    if (!user) return;
    setSentLoading(true);
    const { data: rows } = await (supabase as any)
      .from("match_interactions")
      .select("target_id")
      .eq("user_id", user.id)
      .eq("action", "sent_intro");

    const ids: string[] = (rows || []).map((r: any) => r.target_id);
    if (ids.length === 0) { setSentProfiles([]); setSentLoading(false); return; }

    const { data: matchRows } = await (supabase as any)
      .from("match_profiles")
      .select("id, building, skills_have, skills_need, commitment, experience_level, idea_status, location_pref, startup_stage, equity_pref")
      .in("id", ids);

    const { data: profilesData } = await (supabase as any)
      .from("profiles")
      .select("id, name, username, avatar, color, avatar_url, location, bio")
      .in("id", ids);

    const profileMap: Record<string, any> = {};
    for (const p of (profilesData || [])) profileMap[p.id] = p;

    const result: MatchProfile[] = (matchRows || []).map((row: any) => {
      const p = profileMap[row.id] || {};
      return {
        id: row.id, name: p.name || "User", username: p.username,
        avatar: p.avatar || "", avatarUrl: p.avatar_url,
        color: p.color || "bg-primary", location: p.location, bio: p.bio,
        building: row.building, skills_have: row.skills_have || [],
        skills_need: row.skills_need || [], commitment: row.commitment || "",
        experience_level: row.experience_level || "", idea_status: row.idea_status || "",
        location_pref: row.location_pref || "", startup_stage: row.startup_stage,
        equity_pref: row.equity_pref,
      };
    });
    setSentProfiles(result);
    setSentLoading(false);
  }, [user]);

  // ── Load skipped profiles for the panel ───────────────────────────────────
  const loadSkippedProfiles = useCallback(async () => {
    if (!user) return;
    setSkippedLoading(true);
    const { data: rows } = await (supabase as any)
      .from("match_interactions")
      .select("target_id")
      .eq("user_id", user.id)
      .eq("action", "skipped");

    const ids: string[] = (rows || []).map((r: any) => r.target_id);
    if (ids.length === 0) { setSkippedProfiles([]); setSkippedLoading(false); return; }

    const { data: matchRows } = await (supabase as any)
      .from("match_profiles")
      .select("id, building, skills_have, skills_need, commitment, experience_level, idea_status, location_pref, startup_stage, equity_pref")
      .in("id", ids);

    const { data: profilesData } = await (supabase as any)
      .from("profiles")
      .select("id, name, username, avatar, color, avatar_url, location, bio")
      .in("id", ids);

    const profileMap: Record<string, any> = {};
    for (const p of (profilesData || [])) profileMap[p.id] = p;

    const result: MatchProfile[] = (matchRows || []).map((row: any) => {
      const p = profileMap[row.id] || {};
      return {
        id: row.id, name: p.name || "User", username: p.username,
        avatar: p.avatar || "", avatarUrl: p.avatar_url,
        color: p.color || "bg-primary", location: p.location, bio: p.bio,
        building: row.building, skills_have: row.skills_have || [],
        skills_need: row.skills_need || [], commitment: row.commitment || "",
        experience_level: row.experience_level || "", idea_status: row.idea_status || "",
        location_pref: row.location_pref || "", startup_stage: row.startup_stage,
        equity_pref: row.equity_pref,
      };
    });
    setSkippedProfiles(result);
    setSkippedLoading(false);
  }, [user]);

  // ── Send Intro from skipped panel ─────────────────────────────────────────
  const sendSkippedIntro = async (profile: MatchProfile) => {
    if (!user) return;
    if (introsToday >= INTRO_LIMIT) {
      toast({ title: "Daily limit reached", description: `You can send up to ${INTRO_LIMIT} intros per day.`, variant: "destructive" });
      return;
    }
    setSendingSkippedIntroId(profile.id);

    const introText = getDefaultIntroMessage();
    const { error } = await (supabase as any).from("messages").insert({
      sender_id:   user.id,
      receiver_id: profile.id,
      text:        introText,
      media_type:  "match_intro",
      read:        false,
    });
    if (error) {
      console.error("[Match] sendSkippedIntro error:", error);
      toast({ title: "Something went wrong. Try again.", variant: "destructive" });
      setSendingSkippedIntroId(null);
      return;
    }

    // Overwrite 'skipped' → 'sent_intro' — permanently excludes from pool
    await (supabase as any)
      .from("match_interactions")
      .upsert({ user_id: user.id, target_id: profile.id, action: "sent_intro" }, { onConflict: "user_id,target_id" });

    setIntrosToday(c => c + 1);
    createNotification({
      userId: profile.id,
      type: "collab",
      text: `${user.name} sent you a Match intro`,
      subtext: introText,
      action: `message:${user.id}`,
      actorId: user.id,
    });
    createNotification({
      userId: profile.id,
      type: "message",
      text: introText,
      action: `message:${user.id}`,
      actorId: user.id,
    });
    createNotification({
      userId: profile.id,
      type: "match",
      text: `${user.name} sent you a Match intro`,
      action: `match`,
      actorId: user.id,
    });

    setSkippedProfiles(prev => prev.filter(p => p.id !== profile.id));
    toast({ title: "Intro sent! 🤝", description: `Message sent to ${profile.name}` });
    setSendingSkippedIntroId(null);
  };

  // ── Send Intro — record interaction, remove from pool permanently ─────────
  const sendIntro = async (profile: MatchProfile) => {
    if (!user) return;
    if (introsToday >= INTRO_LIMIT) {
      toast({ title: "Daily limit reached", description: `You can send up to ${INTRO_LIMIT} intros per day.`, variant: "destructive" });
      return;
    }
    setSendingIntro(true);

    const introText = getDefaultIntroMessage();
    const { error } = await (supabase as any).from("messages").insert({
      sender_id:   user.id,
      receiver_id: profile.id,
      text:        introText,
      media_type:  "match_intro",
      read:        false,
    });
    if (error) {
      console.error("[Match] sendIntro error:", error);
      toast({ title: "Something went wrong. Try again.", variant: "destructive" });
      setSendingIntro(false);
      return;
    }

    // Record sent_intro interaction — permanently excludes from pool
    await (supabase as any)
      .from("match_interactions")
      .upsert({ user_id: user.id, target_id: profile.id, action: "sent_intro" }, { onConflict: "user_id,target_id" });

    setIntrosToday(c => c + 1);
    createNotification({
      userId: profile.id,
      type: "collab",
      text: `${user.name} sent you a Match intro`,
      subtext: introText,
      action: `message:${user.id}`,
      actorId: user.id,
    });
    createNotification({
      userId: profile.id,
      type: "message",
      text: introText,
      action: `message:${user.id}`,
      actorId: user.id,
    });
    createNotification({
      userId: profile.id,
      type: "match",
      text: `${user.name} sent you a Match intro`,
      action: `match`,
      actorId: user.id,
    });

    // Remove immediately from ranked + pool — profile exits discovery
    setRanked(prev => prev.filter(p => p.id !== profile.id));
    setPool(prev => prev.filter(p => p.id !== profile.id));
    // idx stays the same — next profile slides into current position

    toast({ title: "Intro sent! 🤝", description: `Message sent to ${profile.name}` });
    setSendingIntro(false);
  };

  // ── Form validation ────────────────────────────────────────────────────────
  function canAdvance(step: number): boolean {
    switch (step) {
      case 0: return formBuilding.trim().length > 0;
      case 1: return formHave.length > 0;
      case 2: return formNeed.length > 0;
      case 3: return !!formCommitment;
      case 4: return !!formExperience;
      case 5: return !!formIdea;
      case 6: return !!formLocPref;
      default: return true;
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SUB-COMPONENTS
  // ═══════════════════════════════════════════════════════════════════════════

  const Avatar = ({ p, size = 10 }: { p: MatchProfile; size?: number }) => (
    <div className={`h-${size} w-${size} rounded-full ${p.color} flex items-center justify-center text-white font-semibold shrink-0 overflow-hidden`}
         style={{ fontSize: size < 10 ? 12 : 14 }}>
      {p.avatarUrl
        ? <img src={p.avatarUrl} alt={p.name} className="w-full h-full object-cover" />
        : <span>{initials(p.name)}</span>}
    </div>
  );

  const SkillPicker = ({ selected, onChange }: { selected: string[]; onChange: (v: string[]) => void }) => (
    <div className="space-y-4">
      {Object.entries(SKILL_CATS).map(([cat, skills]) => (
        <div key={cat}>
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">{cat}</p>
          <div className="flex flex-wrap gap-2">
            {skills.map(s => {
              const sel   = selected.includes(s);
              const maxed = !sel && selected.length >= MAX_SKILLS;
              return (
                <button key={s} disabled={maxed}
                  onClick={() => onChange(sel ? selected.filter(x => x !== s) : [...selected, s])}
                  className={`px-3 py-1.5 rounded-full text-sm font-medium border transition-colors ${
                    sel   ? "bg-primary text-primary-foreground border-primary" :
                    maxed ? "opacity-30 bg-muted border-border text-muted-foreground cursor-not-allowed" :
                            "bg-card border-border text-foreground hover:bg-muted"
                  }`}>{s}</button>
              );
            })}
          </div>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">{selected.length}/{MAX_SKILLS} selected</p>
    </div>
  );

  const RadioGroup = ({ options, value, onChange }: { options: readonly string[]; value: string; onChange: (v: string) => void }) => (
    <div className="flex flex-col gap-2">
      {options.map(opt => (
        <button key={opt} onClick={() => onChange(value === opt ? "" : opt)}
          className={`flex items-center gap-3 px-4 py-3 rounded-xl border text-sm font-medium transition-colors text-left ${
            value === opt ? "bg-primary/10 border-primary text-primary" : "bg-card border-border text-foreground hover:bg-muted"
          }`}>
          <div className={`h-4 w-4 rounded-full border-2 shrink-0 flex items-center justify-center ${value === opt ? "border-primary" : "border-muted-foreground/40"}`}>
            {value === opt && <div className="h-2 w-2 rounded-full bg-primary" />}
          </div>
          {opt}
        </button>
      ))}
    </div>
  );

  const InfoRow = ({ label, value }: { label: string; value: string }) => (
    <div>
      <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide mb-0.5">{label}</p>
      <p className="text-sm text-foreground">{value}</p>
    </div>
  );

  // ── Match card ─────────────────────────────────────────────────────────────
  // Shows "building" from match_profiles — NOT "project" from profiles table
  const MatchCard = ({ p }: { p: MatchProfile }) => (
    <div className="bg-card border border-border rounded-2xl overflow-hidden shadow-sm">
      <div className="p-5 pb-4 flex items-center gap-4">
        <button onClick={() => navigate(`/profile/${p.id}`)} className="shrink-0 rounded-full focus:outline-none">
          <Avatar p={p} size={14} />
        </button>
        <div className="min-w-0 flex-1">
          <button onClick={() => navigate(`/profile/${p.id}`)}
            className="font-bold text-lg text-foreground leading-tight truncate hover:underline text-left w-full">
            {p.name}
          </button>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
            {p.location && <p className="text-xs text-muted-foreground">{p.location}</p>}
            {p.location_pref && <span className="text-xs text-muted-foreground/70">· {p.location_pref}</span>}
          </div>
        </div>
      </div>

      <div className="px-5 pb-5 space-y-4">
        {p.bio      && <InfoRow label="About"    value={p.bio} />}
        {p.building && <InfoRow label="Building" value={p.building} />}

        {p.skills_have.length > 0 && (
          <div>
            <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide mb-1.5">Skills</p>
            <div className="flex flex-wrap gap-1.5">
              {p.skills_have.map(s => (
                <span key={s} className={`text-xs px-2.5 py-1 rounded-full font-medium border ${
                  myData?.skills_need.includes(s)
                    ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-400"
                    : "bg-primary/8 border-primary/20 text-primary"
                }`}>{s}</span>
              ))}
            </div>
          </div>
        )}

        {p.commitment      && <InfoRow label="Commitment"        value={p.commitment} />}
        {p.experience_level && <InfoRow label="Experience"       value={p.experience_level} />}
        {p.idea_status     && <InfoRow label="Idea Status"       value={p.idea_status} />}
        {p.startup_stage   && <InfoRow label="Startup Stage"     value={p.startup_stage} />}
        {p.equity_pref     && <InfoRow label="Equity Preference" value={p.equity_pref} />}
      </div>
    </div>
  );

  // ── Form step content ──────────────────────────────────────────────────────
  const renderFormStep = () => {
    switch (formStep) {
      case 0: return (
        <textarea value={formBuilding} onChange={e => setFormBuilding(e.target.value)}
          placeholder="e.g. An AI tool for indie developers to manage side projects…"
          rows={4}
          className="w-full px-3 py-2.5 rounded-xl bg-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground outline-none focus:border-primary resize-none" />
      );
      case 1: return <SkillPicker selected={formHave} onChange={setFormHave} />;
      case 2: return <SkillPicker selected={formNeed} onChange={setFormNeed} />;
      case 3: return <RadioGroup options={COMMITMENT}     value={formCommitment} onChange={setFormCommitment} />;
      case 4: return <RadioGroup options={EXPERIENCE}     value={formExperience} onChange={setFormExperience} />;
      case 5: return <RadioGroup options={IDEA_STATUS}    value={formIdea}       onChange={setFormIdea} />;
      case 6: return <RadioGroup options={LOC_PREF}       value={formLocPref}    onChange={setFormLocPref} />;
      case 7: return <RadioGroup options={STARTUP_STAGES} value={formStage}      onChange={setFormStage} />;
      case 8: return <RadioGroup options={EQUITY_PREFS}   value={formEquity}     onChange={setFormEquity} />;
      default: return null;
    }
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // RENDER
  // ═══════════════════════════════════════════════════════════════════════════

  if (loading) {
    return (
      <Layout>
        <div className="flex items-center justify-center h-64">
          <div className="h-6 w-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
        </div>
      </Layout>
    );
  }

  // ── FORM (onboarding or edit prefs) ───────────────────────────────────────
  if (!myData || editingPrefs) {
    const isLast = formStep === FORM_STEPS.length - 1;
    const step   = FORM_STEPS[formStep];
    return (
      <Layout>
        <div className="max-w-lg mx-auto px-4 py-6">
          <div className="mb-5">
            {editingPrefs ? (
              <div className="flex items-center gap-2 mb-1">
                <button onClick={() => setEditingPrefs(false)} className="text-muted-foreground hover:text-foreground">
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <h1 className="text-xl font-bold text-foreground">Edit Preferences</h1>
              </div>
            ) : (
              <div className="flex items-center gap-2 mb-1">
                <span className="text-2xl">🤝</span>
                <h1 className="text-xl font-bold text-foreground">Find your co-founder</h1>
              </div>
            )}
            <p className="text-sm text-muted-foreground">Answer a few questions to get matched with the right people.</p>
          </div>

          <div className="flex gap-1 mb-6">
            {FORM_STEPS.map((_, i) => (
              <div key={i} className={`h-1 flex-1 rounded-full transition-colors ${i <= formStep ? "bg-primary" : "bg-border"}`} />
            ))}
          </div>

          <h2 className="text-base font-semibold text-foreground mb-0.5">
            {step.title}
            {step.optional && <span className="text-xs font-normal text-muted-foreground ml-2">(optional)</span>}
          </h2>
          <p className="text-sm text-muted-foreground mb-4">{step.sub}</p>

          <div className="mb-6">{renderFormStep()}</div>

          <div className="flex gap-3">
            {formStep > 0 && (
              <button onClick={() => setFormStep(s => s - 1)}
                className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-border text-sm font-medium text-foreground hover:bg-muted transition-colors">
                <ChevronLeft className="h-4 w-4" /> Back
              </button>
            )}
            <button
              disabled={saving || (!step.optional && !canAdvance(formStep))}
              onClick={isLast ? saveForm : () => setFormStep(s => s + 1)}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
              {saving
                ? <div className="h-4 w-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                : isLast
                  ? <><Check className="h-4 w-4" /> {editingPrefs ? "Save Preferences" : "Finish"}</>
                  : <>{step.optional && !canAdvance(formStep) ? "Skip" : "Next"} <ChevronRight className="h-4 w-4" /></>
              }
            </button>
          </div>
        </div>
      </Layout>
    );
  }

  // ── MAIN UI ────────────────────────────────────────────────────────────────
  const exhausted  = currentProfile === null && hadProfiles;
  const noProfiles = pool.length === 0 && !hadProfiles;
  const introsLeft = INTRO_LIMIT - introsToday;

  // ── Sent Intros Panel ─────────────────────────────────────────────────────
  if (showSentPanel) {
    return (
      <Layout>
        <div className="max-w-lg mx-auto px-4 py-4">
          <div className="flex items-center gap-3 mb-5">
            <button onClick={() => setShowSentPanel(false)}
              className="text-muted-foreground hover:text-foreground">
              <ChevronLeft className="h-5 w-5" />
            </button>
            <h1 className="text-lg font-bold text-foreground">Sent Intros</h1>
          </div>

          {sentLoading ? (
            <div className="flex justify-center py-16">
              <div className="h-6 w-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
            </div>
          ) : sentProfiles.length === 0 ? (
            <div className="text-center py-20">
              <Send className="h-10 w-10 mx-auto mb-3 text-muted-foreground/30" />
              <p className="font-semibold text-foreground mb-1">No intros sent yet</p>
              <p className="text-sm text-muted-foreground">Profiles you send intros to will appear here.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {sentProfiles.map(p => (
                <div key={p.id} className="bg-card border border-border rounded-2xl p-4 flex items-center gap-4">
                  <button onClick={() => navigate(`/profile/${p.id}`)} className="shrink-0">
                    <Avatar p={p} size={12} />
                  </button>
                  <div className="min-w-0 flex-1">
                    <button onClick={() => navigate(`/profile/${p.id}`)}
                      className="font-semibold text-foreground text-sm hover:underline text-left truncate w-full block">
                      {p.name}
                    </button>
                    {p.building && <p className="text-xs text-muted-foreground truncate mt-0.5">{p.building}</p>}
                    {p.skills_have.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {p.skills_have.slice(0, 3).map(s => (
                          <span key={s} className="text-[10px] px-2 py-0.5 rounded-full bg-primary/8 border border-primary/20 text-primary font-medium">{s}</span>
                        ))}
                      </div>
                    )}
                  </div>
                  <button
                    onClick={() => navigate(`/messages?with=${p.id}`)}
                    className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-secondary border border-border text-xs font-medium text-foreground hover:bg-muted transition-colors">
                    Message
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </Layout>
    );
  }

  // ── Skipped Profiles Panel ────────────────────────────────────────────────
  if (showSkippedPanel) {
    return (
      <Layout>
        <div className="max-w-lg mx-auto px-4 py-4">
          <div className="flex items-center gap-3 mb-5">
            <button onClick={() => setShowSkippedPanel(false)}
              className="text-muted-foreground hover:text-foreground">
              <ChevronLeft className="h-5 w-5" />
            </button>
            <h1 className="text-lg font-bold text-foreground">Skipped Profiles</h1>
          </div>

          {skippedLoading ? (
            <div className="flex justify-center py-16">
              <div className="h-6 w-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
            </div>
          ) : skippedProfiles.length === 0 ? (
            <div className="text-center py-20">
              <X className="h-10 w-10 mx-auto mb-3 text-muted-foreground/30" />
              <p className="font-semibold text-foreground mb-1">No skipped profiles</p>
              <p className="text-sm text-muted-foreground">Profiles you skip will appear here.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {skippedProfiles.map(p => (
                <div key={p.id} className="bg-card border border-border rounded-2xl p-4 flex items-center gap-4">
                  <button onClick={() => navigate(`/profile/${p.id}`)} className="shrink-0">
                    <Avatar p={p} size={12} />
                  </button>
                  <div className="min-w-0 flex-1">
                    <button onClick={() => navigate(`/profile/${p.id}`)}
                      className="font-semibold text-foreground text-sm hover:underline text-left truncate w-full block">
                      {p.name}
                    </button>
                    {p.building && <p className="text-xs text-muted-foreground truncate mt-0.5">{p.building}</p>}
                    {p.skills_have.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {p.skills_have.slice(0, 3).map(s => (
                          <span key={s} className="text-[10px] px-2 py-0.5 rounded-full bg-primary/8 border border-primary/20 text-primary font-medium">{s}</span>
                        ))}
                      </div>
                    )}
                  </div>
                  <button
                    onClick={() => sendSkippedIntro(p)}
                    disabled={sendingSkippedIntroId === p.id}
                    className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/90 transition-colors disabled:opacity-50">
                    {sendingSkippedIntroId === p.id
                      ? <div className="h-3 w-3 border border-current border-t-transparent rounded-full animate-spin" />
                      : <Send className="h-3 w-3" />}
                    Send Intro
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="max-w-lg mx-auto px-4 py-4">

        {/* Header */}
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <span className="text-lg">🤝</span>
            <h1 className="text-lg font-bold text-foreground">Co-Founder Match</h1>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={openEditPrefs}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors">
              <Settings2 className="h-3.5 w-3.5" /> Edit Preferences
            </button>
            {/* 3-dot menu */}
            <div className="relative">
              <button
                onClick={() => setMenuOpen(o => !o)}
                className="h-8 w-8 rounded-lg border border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors">
                <MoreHorizontal className="h-4 w-4" />
              </button>
              {menuOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
                  <div className="absolute right-0 top-9 z-20 bg-card border border-border rounded-xl shadow-lg py-1 w-48">
                    <button
                      onClick={() => {
                        setMenuOpen(false);
                        setShowSentPanel(true);
                        loadSentProfiles();
                      }}
                      className="w-full text-left px-4 py-2.5 text-sm text-foreground hover:bg-muted transition-colors flex items-center gap-2">
                      <Send className="h-4 w-4 text-muted-foreground" /> Sent Intros
                    </button>
                    <button
                      onClick={() => {
                        setMenuOpen(false);
                        setShowSkippedPanel(true);
                        loadSkippedProfiles();
                      }}
                      className="w-full text-left px-4 py-2.5 text-sm text-foreground hover:bg-muted transition-colors flex items-center gap-2">
                      <X className="h-4 w-4 text-muted-foreground" /> Skipped Profiles
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* No profiles */}
        {noProfiles && (
          <div className="text-center py-20">
            <Users className="h-12 w-12 mx-auto mb-3 text-muted-foreground/30" />
            <p className="font-semibold text-foreground mb-1">No profiles yet</p>
            <p className="text-sm text-muted-foreground max-w-xs mx-auto">
              You'll be matched when more people complete their Match profile.
            </p>
          </div>
        )}

        {/* Exhausted */}
        {!noProfiles && exhausted && (
          <div className="text-center py-20">
            <div className="text-4xl mb-3">🎉</div>
            <p className="font-semibold text-foreground mb-1">You've seen all available profiles for now</p>
            <p className="text-sm text-muted-foreground mb-5">Check back soon — new co-founders join every day.</p>
            <div className="flex items-center justify-center gap-3">
              <button onClick={() => { if (myData) { ssSaveIdx(user!.id, 0); doRank(myData, pool, 0); } }}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors">
                <Shuffle className="h-4 w-4" /> See again
              </button>
            </div>
          </div>
        )}

        {/* Current card */}
        {!noProfiles && !exhausted && currentProfile && (
          <>
            <MatchCard p={currentProfile} />

            <div className="flex gap-3 mt-4">
              <button onClick={handleSkip}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-secondary border border-border text-sm font-semibold text-foreground hover:bg-secondary/70 transition-colors">
                <X className="h-4 w-4" /> Skip
              </button>
              <button onClick={() => sendIntro(currentProfile)} disabled={sendingIntro}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 disabled:opacity-50 transition-colors">
                {sendingIntro
                  ? <div className="h-4 w-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                  : <><Send className="h-4 w-4" /> Send Intro</>}
              </button>
            </div>

            <p className="text-xs text-muted-foreground text-center mt-2">
              {introsLeft} intro{introsLeft !== 1 ? "s" : ""} left today
            </p>
          </>
        )}
      </div>
    </Layout>
  );
}

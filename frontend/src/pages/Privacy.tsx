import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";

export default function Privacy() {
  const navigate = useNavigate();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="max-w-3xl mx-auto px-6 py-8">
        <button
          onClick={() => navigate(-1)}
          className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-8"
        >
          <ArrowLeft className="h-4 w-4" /> Back
        </button>

        <div className="mb-10">
          <h1 className="text-3xl font-bold mb-2">Privacy Policy</h1>
          <p className="text-sm text-muted-foreground">Effective Date: May 18, 2026</p>
        </div>

        <p className="mb-4 text-sm leading-relaxed text-muted-foreground">Your privacy matters to us. This Privacy Policy explains what information Prolifier collects, why we collect it, how we use it, and what rights you have over your data.</p>
        <p className="mb-10 text-sm leading-relaxed text-muted-foreground">This policy applies to everyone who uses the Prolifier platform at prolifier.com, wherever they are in the world.</p>

        <Section title="1. What We Collect">
          <SubHeading>Information you give us</SubHeading>
          <ul>
            <li>Name, email address, and password when you create an account;</li>
            <li>Profile details — bio, profile photo, and what you're building;</li>
            <li>Answers to our co-founder matching questionnaire;</li>
            <li>Content you create — posts, comments, and community activity;</li>
            <li>Messages you send to other users;</li>
            <li>Communications you send to our support team.</li>
          </ul>
          <SubHeading>Information we collect automatically</SubHeading>
          <ul>
            <li>IP address, browser type, and device information;</li>
            <li>Pages you visit and features you use;</li>
            <li>Login history — when and from where;</li>
            <li>Error reports (never contain messages or passwords);</li>
            <li>Basic analytics — page views and session lengths.</li>
          </ul>
          <SubHeading>From third parties</SubHeading>
          <p>If you sign in with Google, we receive your name, email, and profile photo. Nothing else from external sources.</p>
        </Section>

        <Section title="2. Why We Use Your Data">
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold text-foreground">Data</th>
                  <th className="text-left px-4 py-3 font-semibold text-foreground">Purpose</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {[
                  ["Name & email", "Account creation, verification, important updates"],
                  ["Password", "Account security — stored encrypted, never readable"],
                  ["Profile & matching answers", "Founder discovery and co-founder matching"],
                  ["Posts & activity", "Running the Feed, Communities, and platform features"],
                  ["Messages", "Real-time message delivery"],
                  ["Login history", "Security — showing where your account was accessed"],
                  ["IP address", "Preventing abuse, fraud, and spam"],
                  ["Analytics data", "Understanding usage to improve the platform"],
                  ["Error reports", "Finding and fixing bugs"],
                ].map(([data, purpose]) => (
                  <tr key={data} className="hover:bg-muted/30 transition-colors">
                    <td className="px-4 py-3 font-medium text-foreground align-top">{data}</td>
                    <td className="px-4 py-3 text-muted-foreground align-top">{purpose}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="3. What We Will Never Do">
          <ul>
            <li>Sell your personal data to anyone;</li>
            <li>Run ads or share data with advertising networks;</li>
            <li>Share your private messages with third parties (unless required by law);</li>
            <li>Store your password in plain text — ever;</li>
            <li>Use your data beyond what's described in this policy.</li>
          </ul>
        </Section>

        <Section title="4. Who We Share Data With">
          <SubHeading>Other users</SubHeading>
          <p>Your public profile — name, photo, bio, and posts — is visible to registered users. Messages are private between you and the recipient.</p>
          <SubHeading>Service providers</SubHeading>
          <p>We use trusted services for hosting, infrastructure, and analytics. They only receive data needed to do their job and can't use it for anything else.</p>
          <SubHeading>Legal requirements</SubHeading>
          <p>If required by law or a court order, we may have to disclose information. We'll always push back on overbroad requests and notify you when legally possible.</p>
          <SubHeading>Business changes</SubHeading>
          <p>If Prolifier is acquired or merges with another company, we'll notify you before any data transfer and give you options.</p>
        </Section>

        <Section title="5. Cookies">
          <p>We use cookies to keep you logged in and make the Platform work reliably. You can control them in your browser settings. In regions with cookie consent laws, we'll ask before setting non-essential cookies.</p>
        </Section>

        <Section title="6. How Long We Keep Your Data">
          <p>We keep your data while your account is active. If you delete your account:</p>
          <ul>
            <li>Profile, posts, and messages deleted from active systems within 30 days;</li>
            <li>Backups cleared within another 30 days;</li>
            <li>Some records kept longer if required by law or to resolve open disputes.</li>
          </ul>
        </Section>

        <Section title="7. Security">
          <p>We protect your data with encrypted connections, hashed passwords, restricted system access, and real-time error monitoring. No system is 100% secure — use a strong, unique password. If you suspect a breach, contact prolifiersupport@gmail.com immediately.</p>
        </Section>

        <Section title="8. International Users">
          <p>Your data may be processed in India where our team is based. We ensure international transfers have appropriate protections.</p>
          <SubHeading>EU / EEA users</SubHeading>
          <p>We comply with GDPR. You can lodge a complaint with your local supervisory authority.</p>
          <SubHeading>UK users</SubHeading>
          <p>We comply with UK GDPR and the Data Protection Act 2018.</p>
          <SubHeading>California users</SubHeading>
          <p>Under CCPA, you have the right to know what data we collect and request deletion. We don't sell your data.</p>
        </Section>

        <Section title="9. Your Rights">
          <ul>
            <li><strong>Access</strong> — request a copy of your data;</li>
            <li><strong>Correct</strong> — update inaccurate information (most in settings);</li>
            <li><strong>Delete</strong> — close your account and remove your data;</li>
            <li><strong>Portability</strong> — receive your data in a readable format;</li>
            <li><strong>Object</strong> — opt out of certain processing like non-essential emails;</li>
            <li><strong>Withdraw consent</strong> — at any time where processing is consent-based.</li>
          </ul>
          <p>Email prolifiersupport@gmail.com to exercise any right. We'll respond within 30 days.</p>
        </Section>

        <Section title="10. Children's Privacy">
          <p>Prolifier is not for anyone under 18. We don't knowingly collect data from minors. If you believe a child has an account, contact us and we'll remove it promptly.</p>
        </Section>

        <Section title="11. Changes to This Policy">
          <p>We'll notify you of meaningful changes via email or through the Platform. Continuing to use Prolifier after an update means you accept the changes.</p>
        </Section>

        <Section title="12. Contact Us">
          <p><strong>Team Prolifier</strong></p>
          <p>Email: prolifiersupport@gmail.com</p>
          <p>Website: prolifier.com</p>
          <p className="mt-2">For data requests, include "Privacy Request" in your subject line. We'll acknowledge within 24 hours and resolve within 30 days.</p>
        </Section>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-8 pb-8 border-b border-border last:border-0">
      <h2 className="text-base font-semibold text-foreground mb-3">{title}</h2>
      <div className="text-sm leading-relaxed text-muted-foreground space-y-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1.5">
        {children}
      </div>
    </div>
  );
}

function SubHeading({ children }: { children: React.ReactNode }) {
  return <p className="font-semibold text-foreground">{children}</p>;
}

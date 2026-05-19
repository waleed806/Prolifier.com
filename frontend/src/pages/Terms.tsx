import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";

export default function Terms() {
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
          <h1 className="text-3xl font-bold mb-2">Terms & Conditions</h1>
          <p className="text-sm text-muted-foreground">Effective Date: May 18, 2026</p>
        </div>

        <p className="mb-4 text-sm leading-relaxed text-muted-foreground">Welcome to Prolifier. These Terms and Conditions ("Terms") govern your use of the Prolifier platform and website at prolifier.com. By signing up or using the Platform in any way, you agree to these Terms. If you don't agree, please don't use the Platform.</p>
        <p className="mb-10 text-sm leading-relaxed text-muted-foreground">These Terms apply to all users worldwide. When we say "Prolifier," "we," "us," or "our," we mean the team behind this platform.</p>

        <Section title="1. Who Can Use Prolifier">
          <p>You can use Prolifier if you:</p>
          <ul>
            <li>Are at least 18 years old (or the age of majority in your country, whichever is higher);</li>
            <li>Have the legal right to enter into this agreement;</li>
            <li>Are not banned from using the Platform under any applicable law;</li>
            <li>Haven't had a Prolifier account permanently removed for breaking these Terms before.</li>
          </ul>
          <p>If you're using the Platform on behalf of a company or organization, you confirm you have the authority to agree to these Terms on their behalf.</p>
        </Section>

        <Section title="2. Your Account">
          <p>When you create an account, you agree to:</p>
          <ul>
            <li>Provide accurate and up-to-date information;</li>
            <li>Keep your login credentials private and not share them with anyone;</li>
            <li>Let us know right away at prolifiersupport@gmail.com if you think your account has been compromised;</li>
            <li>Take responsibility for everything that happens under your account.</li>
          </ul>
          <p>You may not create fake accounts, impersonate someone else, or register on behalf of another person without their permission.</p>
        </Section>

        <Section title="3. What Prolifier Is">
          <p>Prolifier is a social platform built for founders, indie hackers, developers, designers, marketers, and builders — people who are creating startups, products, or side projects.</p>
          <SubHeading>Feed and Posts</SubHeading>
          <p>Share updates about what you're building — milestones, lessons, launches, ideas.</p>
          <SubHeading>Co-Founder Matching</SubHeading>
          <p>Find potential co-founders based on skills, interests, and what you're building. Matching is a discovery tool — not a guarantee of compatibility. Use your own judgment before entering any working relationship.</p>
          <SubHeading>Direct Messaging</SubHeading>
          <p>Send private messages to other users. We're not a party to your conversations.</p>
          <SubHeading>Communities</SubHeading>
          <p>Join or create communities around topics and building themes. Community creators are responsible for how their communities are run.</p>
          <SubHeading>People Discovery & Connections</SubHeading>
          <p>Search for builders, follow and connect with other users to grow your network.</p>
        </Section>

        <Section title="4. Your Content">
          <p>You keep ownership of everything you post. By posting, you give us permission to display and distribute it as part of running the service. This ends when you delete your content or close your account.</p>
          <p>You confirm that your content doesn't infringe anyone's rights and is honest and not misleading.</p>
        </Section>

        <Section title="5. What You Can't Do">
          <ul>
            <li>Post hateful, threatening, harassing, or abusive content;</li>
            <li>Impersonate another person or misrepresent who you are;</li>
            <li>Share false or misleading information about yourself or your work;</li>
            <li>Solicit money or sensitive information under false pretenses;</li>
            <li>Spam users or send unsolicited bulk messages;</li>
            <li>Upload malware or harmful code;</li>
            <li>Scrape data using automated tools;</li>
            <li>Try to gain unauthorized access to any part of the Platform;</li>
            <li>Use the Platform for anything illegal;</li>
            <li>Promote pyramid schemes or unregulated investment advice;</li>
            <li>Use bots or scripts for fake engagement or mass outreach.</li>
          </ul>
        </Section>

        <Section title="6. Intellectual Property">
          <p>The Prolifier name, logo, and design belong to us. Your content is yours — we don't claim ownership of what you create.</p>
        </Section>

        <Section title="7. No Guarantees">
          <p>Prolifier is provided as-is. We don't guarantee the Platform will always be available, that co-founder matches will succeed, or that any user's profile is verified. We're not a recruiter or background-check service — use your own judgment.</p>
        </Section>

        <Section title="8. Limitation of Liability">
          <p>To the fullest extent allowed by law, Prolifier will not be liable for indirect, incidental, or consequential damages. Our total liability will not exceed what you've paid us in the twelve months before any claim.</p>
        </Section>

        <Section title="9. Termination">
          <p>We can suspend or remove your account at any time for violations of these Terms. You can close your account anytime through settings or by emailing prolifiersupport@gmail.com.</p>
        </Section>

        <Section title="10. Governing Law">
          <p>These Terms are governed by the laws of India. Disputes will be settled through arbitration under Indian law. EU/UK consumer protection rights are not limited by these Terms.</p>
        </Section>

        <Section title="11. Changes to These Terms">
          <p>We'll notify you of significant changes via email or in-app notice. Continuing to use Prolifier after changes go live means you accept them.</p>
        </Section>

        <Section title="12. Contact Us">
          <p><strong>Team Prolifier</strong></p>
          <p>Email: prolifiersupport@gmail.com</p>
          <p>Website: prolifier.com</p>
          <p className="mt-2">For grievances, email us with subject "Grievance" — we'll respond within 24 hours and resolve within 15 days.</p>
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

export default function Privacy() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="max-w-3xl mx-auto px-6 py-12">
        <h1 className="text-3xl font-bold mb-1">Privacy Policy</h1>
        <p className="text-sm text-muted-foreground mb-10">Effective Date: May 18, 2026</p>

        <p className="mb-6 text-sm leading-relaxed">Your privacy matters to us. This Privacy Policy explains what information Prolifier collects, why we collect it, how we use it, and what rights you have over your data.</p>
        <p className="mb-10 text-sm leading-relaxed">This policy applies to everyone who uses the Prolifier platform at prolifier.com, wherever they are in the world. By using the Platform, you agree to the practices described here.</p>

        <Section title="1. What We Collect">
          <SubHeading>Information you give us</SubHeading>
          <p>When you sign up and use Prolifier, you share:</p>
          <ul>
            <li>Your name, email address, and password when you create an account;</li>
            <li>Profile details — your name, bio, profile photo, and information about what you're building;</li>
            <li>Answers to our matching questionnaire, which helps us connect you with potential co-founders;</li>
            <li>Content you create — posts, comments, and community activity;</li>
            <li>Messages you send to other users through the Platform;</li>
            <li>Any communications you send to our support team.</li>
          </ul>
          <SubHeading>Information we collect automatically</SubHeading>
          <p>When you use the Platform, we automatically collect some technical data:</p>
          <ul>
            <li>Your IP address, browser type, and device information;</li>
            <li>Pages you visit and features you use;</li>
            <li>Login history — when you logged in and from where;</li>
            <li>Error reports when something crashes or goes wrong (these never contain your messages or passwords);</li>
            <li>Basic analytics data such as page views and session lengths.</li>
          </ul>
          <SubHeading>Information from third parties</SubHeading>
          <p>If you choose to sign in with Google, we receive your name, email address, and profile photo from Google. We don't collect anything else from external sources.</p>
        </Section>

        <Section title="2. Why We Use Your Data">
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse mt-2">
              <thead>
                <tr className="border-b border-border">
                  <th className="text-left py-2 pr-4 font-semibold text-foreground">What We Use</th>
                  <th className="text-left py-2 font-semibold text-foreground">Why</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {[
                  ["Name and email", "To create your account, verify your identity, and send you important updates"],
                  ["Password", "To secure your account. Stored encrypted — never readable by anyone, including us"],
                  ["Profile information and co-founder matching responses", "To power founder discovery, co-founder matching recommendations, and display your profile to other users"],
                  ["Posts and activity", "To run the Feed, Communities, and other platform features"],
                  ["Messages", "To deliver your messages to the right person in real time"],
                  ["Login history", "To show you where your account has been accessed, for your security"],
                  ["IP address", "To prevent abuse, fraud, and spam on the Platform"],
                  ["Analytics data", "To understand how people use the Platform so we can improve it"],
                  ["Error reports", "To find and fix bugs and crashes"],
                ].map(([what, why]) => (
                  <tr key={what}>
                    <td className="py-2 pr-4 align-top font-medium text-foreground">{what}</td>
                    <td className="py-2 align-top">{why}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="3. What We Will Never Do">
          <ul>
            <li>We will never sell your personal data to anyone.</li>
            <li>We do not run ads on the Platform, and we don't share your data with advertising networks.</li>
            <li>We will never share your private messages with third parties, unless required by law.</li>
            <li>We do not store your password in plain text. Ever.</li>
            <li>We do not use your data for any purpose beyond what's described in this policy.</li>
          </ul>
        </Section>

        <Section title="4. Who We Share Data With">
          <SubHeading>Other users</SubHeading>
          <p>Your public profile — name, photo, bio, founder information, and posts — is visible to other registered users. Direct messages are private between you and the recipient.</p>
          <SubHeading>Service providers</SubHeading>
          <p>We use trusted third-party services to help us run the Platform — things like hosting, infrastructure, and analytics. These providers only receive the data they need to do their job, and they're contractually prohibited from using it for anything else.</p>
          <SubHeading>Legal requirements</SubHeading>
          <p>If we're required by law, a court order, or a valid government request to disclose certain information, we may have to comply. We'll always push back on requests that seem overbroad, and we'll notify you when we legally can.</p>
          <SubHeading>Business changes</SubHeading>
          <p>If Prolifier is ever acquired or merges with another company, your data may transfer as part of that process. We'll let you know before that happens and give you options.</p>
        </Section>

        <Section title="5. Cookies">
          <p>We use cookies to keep you logged in, understand how people use the Platform, and make it work reliably. You can control cookies in your browser settings, though turning off certain ones may affect how the Platform functions.</p>
          <p>If you're in the EU, UK, or a region with cookie consent laws, we'll ask for your permission before setting non-essential cookies.</p>
        </Section>

        <Section title="6. How Long We Keep Your Data">
          <p>We keep your data for as long as your account is active. If you delete your account:</p>
          <ul>
            <li>Your profile, posts, and messages are deleted from active systems within 30 days;</li>
            <li>Backup systems may retain data for up to 30 days after that, then it's gone;</li>
            <li>We may keep some records longer if required by law or to resolve an open dispute.</li>
          </ul>
          <p>We don't hold onto data longer than we need to. That's a promise.</p>
        </Section>

        <Section title="7. Security">
          <p>We take reasonable and industry-standard measures to protect your data — encrypted connections, hashed passwords, restricted access to production systems, and real-time error monitoring.</p>
          <p>That said, no system is 100% secure. Use a strong, unique password. If you suspect your account has been compromised, contact us immediately at prolifiersupport@gmail.com.</p>
        </Section>

        <Section title="8. International Users">
          <p>Prolifier is a global platform. Your data may be stored or processed in countries other than your own, including India where our team is based. We ensure that any international transfers of data are handled with appropriate protections in place.</p>
          <SubHeading>EU and EEA users</SubHeading>
          <p>We process your data in line with the General Data Protection Regulation (GDPR). You have the rights listed in Section 9 below, and you can lodge a complaint with your local supervisory authority if you believe we've mishandled your data.</p>
          <SubHeading>UK users</SubHeading>
          <p>We comply with the UK GDPR and Data Protection Act 2018. You can contact the ICO if you have concerns.</p>
          <SubHeading>California users</SubHeading>
          <p>Under the CCPA, you have the right to know what data we collect, request deletion, and opt out of data sales. We don't sell your data, so the last one doesn't apply — but the rest do.</p>
        </Section>

        <Section title="9. Your Rights">
          <p>Wherever you are in the world, you have rights over your personal data:</p>
          <ul>
            <li><strong>Access</strong> — request a copy of the data we hold about you;</li>
            <li><strong>Correct</strong> — update inaccurate information (most of this you can do directly in settings);</li>
            <li><strong>Delete</strong> — close your account and have your data removed;</li>
            <li><strong>Portability</strong> — receive your data in a readable format;</li>
            <li><strong>Object</strong> — opt out of certain types of processing, like non-essential emails;</li>
            <li><strong>Withdraw consent</strong> — where processing is based on consent, you can take it back at any time.</li>
          </ul>
          <p>To exercise any of these rights, email us at prolifiersupport@gmail.com. We'll respond within 30 days.</p>
        </Section>

        <Section title="10. Children's Privacy">
          <p>Prolifier is not for anyone under 18. We don't knowingly collect data from minors. If you believe a child has created an account, please let us know and we'll remove it promptly.</p>
        </Section>

        <Section title="11. Account Responsibility and User Visibility">
          <p>Some parts of your profile, posts, founder activity, and community participation may be visible to other users on the Platform. Please avoid sharing confidential business information, sensitive personal data, passwords, financial details, or anything you would not want publicly accessible.</p>
        </Section>

        <Section title="12. Changes to This Policy">
          <p>We'll update this policy as the Platform grows. When we make meaningful changes, we'll notify you by email or through the Platform. The effective date at the top will always show when it was last updated.</p>
          <p>Continuing to use Prolifier after a policy update means you accept the changes.</p>
        </Section>

        <Section title="13. Contact Us">
          <p>Privacy questions, data requests, or concerns — we're here:</p>
          <p><strong>Team Prolifier</strong><br />Email: prolifiersupport@gmail.com<br />Website: prolifier.com</p>
          <p>For data-related requests, include "Privacy Request" in your subject line. We'll acknowledge within 24 hours and resolve within 30 days.</p>
        </Section>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-8">
      <h2 className="text-lg font-semibold mb-3">{title}</h2>
      <div className="text-sm leading-relaxed text-muted-foreground space-y-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1">
        {children}
      </div>
    </div>
  );
}

function SubHeading({ children }: { children: React.ReactNode }) {
  return <p className="font-semibold text-foreground mt-4">{children}</p>;
}

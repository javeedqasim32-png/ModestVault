import type { Metadata } from "next";
import Link from "next/link";

/**
 * Public Support page. Registered as the "Support URL" for the Modaire iOS
 * app in App Store Connect, so it must stay reachable without signing in.
 * FAQ answers mirror the policies on /policies — keep them in sync.
 */

export const metadata: Metadata = {
    title: "Support — Modaire",
    description: "Get help with buying, selling, orders, payouts, and your Modaire account.",
};

const SUPPORT_EMAIL = "shopmodaire@gmail.com";

const faqs: { q: string; a: React.ReactNode }[] = [
    {
        q: "How do I contact Modaire?",
        a: (
            <>
                Email us at{" "}
                <a className="underline" href={`mailto:${SUPPORT_EMAIL}`}>
                    {SUPPORT_EMAIL}
                </a>
                . We reply within 1–2 business days. Please include your order number if your question is about a purchase.
            </>
        ),
    },
    {
        q: "Where is my order?",
        a: "Open Orders in the app (or Purchases in your dashboard on the web). Each order shows its shipping status and tracking number once the seller has shipped. Sellers ship within 3 business days of a sale.",
    },
    {
        q: "The item isn't as described. Can I return it?",
        a: (
            <>
                Yes — within 3 days of delivery, if the item is significantly not as described. Message the seller from your order with photos of the issue. If it isn&apos;t resolved within 48 hours, Modaire will mediate. See our{" "}
                <Link className="underline" href="/policies#refunds">
                    Return &amp; Refund Policy
                </Link>
                .
            </>
        ),
    },
    {
        q: "How does Make an Offer work?",
        a: "Tap Make an Offer on a listing. The seller can accept, decline, or counter. Offers expire after 48 hours. If your offer is accepted, the item is reserved for you and you pay the agreed price at checkout.",
    },
    {
        q: "How do I start selling?",
        a: "Go to Sell in the app or on the website. You'll connect a Stripe account so payouts can reach your bank. Listings are reviewed before they go live.",
    },
    {
        q: "When do sellers get paid?",
        a: "Payouts are released 3 days after the buyer receives the item. Modaire charges a 15% commission; Stripe processing fees are additional.",
    },
    {
        q: "I forgot my password.",
        a: "On the sign-in screen, tap Forgot password and we'll email you a reset link.",
    },
    {
        q: "How do I delete my account?",
        a: (
            <>
                In the app, go to <strong>Account → Delete account</strong> and confirm. This permanently deletes your account and personal data, except records we are legally required to keep (such as completed transactions). You can also email{" "}
                <a className="underline" href={`mailto:${SUPPORT_EMAIL}`}>
                    {SUPPORT_EMAIL}
                </a>{" "}
                from your account email and we&apos;ll delete it for you.
            </>
        ),
    },
    {
        q: "How do I report a listing, comment, or user?",
        a: (
            <>
                Use the ⋮ menu on a comment to report it, or email us with a link to the listing or profile. Never pay or share contact details outside Modaire — we can only protect purchases made through checkout.
            </>
        ),
    },
];

export default function SupportPage() {
    return (
        <div className="min-h-screen bg-[#f4efea]">
            <div className="mx-auto w-full max-w-[860px] border-y border-[#ddd3cb] bg-[#f4efea] px-6 py-10 sm:px-8 sm:py-14">
                <h1
                    className="mb-2 text-[28px] leading-tight text-[#2f2925] sm:text-[32px]"
                    style={{ fontFamily: "var(--font-serif), serif", fontWeight: 400 }}
                >
                    Support
                </h1>
                <p className="mb-8 text-[15px] text-[#4a3d33]">
                    Need help? Email{" "}
                    <a className="underline" href={`mailto:${SUPPORT_EMAIL}`}>
                        {SUPPORT_EMAIL}
                    </a>{" "}
                    — or find a quick answer below.
                </p>

                <div className="divide-y divide-[#ddd3cb] border-y border-[#ddd3cb]">
                    {faqs.map((f) => (
                        <details key={f.q} className="group py-4">
                            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[16px] text-[#2f2925]">
                                {f.q}
                                <span className="text-[#8a7667] transition-transform group-open:rotate-45">+</span>
                            </summary>
                            <div className="pt-3 text-[15px] leading-[1.6] text-[#4a3d33]">{f.a}</div>
                        </details>
                    ))}
                </div>

                <p className="mt-8 text-[14px] text-[#8a7667]">
                    <Link className="underline" href="/privacy">Privacy Policy</Link>
                    {" · "}
                    <Link className="underline" href="/terms">Terms</Link>
                    {" · "}
                    <Link className="underline" href="/policies">All policies</Link>
                </p>
            </div>
        </div>
    );
}

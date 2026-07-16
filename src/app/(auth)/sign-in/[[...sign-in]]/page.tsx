import { SignIn } from "@clerk/nextjs";
import { BorderBeam } from "@/components/magicui/border-beam";

const clerkAppearance = {
  elements: {
    rootBox: "w-full",
    cardBox: "bg-transparent shadow-none",
    card: "bg-transparent shadow-none",
    headerTitle: "text-white",
    headerSubtitle: "text-gray-300",
    socialButtonsBlockButton: "border border-white/10 text-white hover:bg-white/5",
    socialButtonsBlockButtonText: "text-white",
    dividerLine: "bg-white/10",
    dividerText: "text-gray-400",
    formFieldLabel: "text-gray-200",
    formFieldInput: "border border-white/10 bg-white/5 text-white placeholder:text-gray-500 focus:border-white/30",
    formButtonPrimary:
      "bg-[linear-gradient(90deg,var(--color-accent-from),var(--color-accent-to))] text-white shadow-none hover:opacity-90",
    footerActionText: "text-gray-400",
    footerActionLink: "text-white hover:underline",
    identityPreviewText: "text-white",
    identityPreviewEditButton: "text-white",
  },
};

export default function SignInPage() {
  return (
    <div className="relative w-full max-w-md overflow-hidden rounded-3xl border border-white/10 bg-black/20 p-8 backdrop-blur-md">
      <SignIn appearance={clerkAppearance} />
      <BorderBeam />
    </div>
  );
}

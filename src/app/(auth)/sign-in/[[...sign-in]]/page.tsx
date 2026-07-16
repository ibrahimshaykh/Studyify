import { SignIn } from "@clerk/nextjs";
import { BorderBeam } from "@/components/magicui/border-beam";

const clerkAppearance = {
  elements: {
    rootBox: "w-full",
    cardBox: "bg-transparent shadow-none",
    card: "bg-transparent shadow-none",
    headerTitle: "text-foreground",
    headerSubtitle: "text-muted-foreground",
    socialButtonsBlockButton: "border border-border text-foreground hover:bg-accent/50",
    socialButtonsBlockButtonText: "text-foreground",
    dividerLine: "bg-border",
    dividerText: "text-muted-foreground",
    formFieldLabel: "text-foreground",
    formFieldInput: "border border-border bg-input/30 text-foreground placeholder:text-muted-foreground focus:border-ring",
    formButtonPrimary:
      "bg-[linear-gradient(90deg,var(--color-accent-from),var(--color-accent-to))] text-white shadow-none hover:opacity-90",
    footerActionText: "text-muted-foreground",
    footerActionLink: "text-foreground hover:underline",
    identityPreviewText: "text-foreground",
    identityPreviewEditButton: "text-foreground",
  },
};

export default function SignInPage() {
  return (
    <div className="relative w-full max-w-md overflow-hidden rounded-3xl border border-border bg-card/60 p-8 backdrop-blur-md">
      <SignIn appearance={clerkAppearance} />
      <BorderBeam />
    </div>
  );
}

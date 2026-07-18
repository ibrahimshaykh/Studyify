import { SignUp } from "@clerk/nextjs";
import { BorderBeam } from "@/components/magicui/border-beam";

const clerkAppearance = {
  elements: {
    rootBox: "w-full",
    cardBox: "w-full max-w-none bg-transparent shadow-none",
    card: "w-full max-w-none bg-transparent shadow-none",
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

export default function SignUpPage() {
  return (
    <div className="relative w-full max-w-lg overflow-hidden rounded-3xl border border-border bg-card/60 p-4 backdrop-blur-md sm:p-10">
      <SignUp appearance={clerkAppearance} />
      <BorderBeam />
    </div>
  );
}

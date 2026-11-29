import Image from "next/image";
import { cn } from "@/lib/cn";
// Imported, not served from public/: an imported image gets the basePath (staging runs
// under /capstone26/cp26ssa2), while a "/logo.png" string would point at the site root.
import logo from "./logo.png";

/** ModDeck icon, shown in every header. */
export function LogoMark({ size = "md" }: { size?: "md" | "lg" }) {
  const px = size === "lg" ? 56 : 40;
  return (
    <Image
      src={logo}
      alt=""
      aria-hidden="true"
      width={px}
      height={px}
      unoptimized
      className="block shrink-0"
    />
  );
}

export function Logo({ size = "md", className }: { size?: "md" | "lg"; className?: string }) {
  return (
    <span className={cn("flex items-center gap-2.5", size === "lg" && "gap-3", className)}>
      <LogoMark size={size} />
      <span className={cn("font-bold tracking-tight", size === "lg" ? "text-2xl" : "text-lg")}>
        ModDeck
      </span>
    </span>
  );
}

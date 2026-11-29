import Image from "next/image";
import { cn } from "@/lib/cn";

/** ModDeck icon (public/logo.png), shown in every header. */
export function LogoMark({ size = "md" }: { size?: "md" | "lg" }) {
  const px = size === "lg" ? 44 : 32;
  return (
    <Image
      src="/logo.png"
      alt=""
      aria-hidden="true"
      width={px}
      height={px}
      unoptimized
      className="shrink-0"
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

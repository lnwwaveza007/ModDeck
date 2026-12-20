import Link from "next/link";
import { GuestUsersControl } from "@/components/shell/GuestUsersControl";
import { HostNav } from "@/components/shell/HostNav";
import { ImpersonateControl } from "@/components/shell/ImpersonateControl";
import { LanguageSwitch } from "@/components/shell/LanguageSwitch";
import { Logo } from "@/components/shell/Logo";
import { LogoutButton } from "@/components/shell/LogoutButton";

// MD-15 H01/H12 header: logo, section tabs, then admin impersonation, language and logout at the right.
export default function HostNavLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <header className="flex flex-wrap items-center gap-x-7 gap-y-2 border-b border-neutral-200 bg-background px-6">
        <Link
          href="/decks"
          className="flex h-16 items-center rounded-md focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Logo />
        </Link>
        <HostNav />
        <div className="flex items-center gap-2">
          <GuestUsersControl />
          <ImpersonateControl />
          <LanguageSwitch />
          <LogoutButton />
        </div>
      </header>
      <main className="flex flex-1 flex-col">{children}</main>
    </>
  );
}

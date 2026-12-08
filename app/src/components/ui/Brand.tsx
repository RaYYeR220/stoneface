import Link from "next/link";

export function BrandMark() {
  return (
    <span className="relative inline-block w-[18px] h-[18px]" aria-hidden="true">
      <i className="absolute left-[1px] top-[2px] w-[10px] h-[14px] rounded-[2px] border-[1.25px] border-[var(--ink)] bg-[var(--ground)] -rotate-[8deg]" />
      <i className="absolute left-[7px] top-[2px] w-[10px] h-[14px] rounded-[2px] border-[1.25px] border-[var(--accent)] bg-[var(--ground)] rotate-[8deg]" />
    </span>
  );
}

export function Nav({ overlay = false }: { overlay?: boolean }) {
  return (
    <nav className={`${overlay ? "absolute top-0 left-0 right-0" : "relative"} z-[4] h-[72px] flex items-center justify-between px-6 md:px-8`}>
      <Link href="/" className="flex items-center gap-[10px] font-semibold text-[17px] tracking-[-0.02em]">
        <BrandMark />
        Stoneface
      </Link>
      <div className="flex items-center gap-[30px] text-[14px] text-[var(--ink-2)]">
        <Link className="hidden md:inline hover:text-[var(--ink)]" href="/how">
          How it works
        </Link>
        <Link className="hidden md:inline hover:text-[var(--ink)]" href="/fairness">
          Fairness
        </Link>
        <Link className="h-[34px] px-4 inline-flex items-center rounded-full bg-[var(--ink)] text-[var(--ground)] font-medium hover:bg-black" href="/play">
          Sit down
        </Link>
      </div>
    </nav>
  );
}

export function Footer() {
  return (
    <footer className="relative z-[2] border-t border-[var(--hair)] px-6 md:px-8 pt-5 pb-7 flex flex-col md:flex-row justify-between gap-3 text-[12.5px] text-[var(--ink-3)]">
      <span>Stoneface · No-limit hold&apos;em on Sepolia</span>
      <span>This project is not audited, endorsed or operated by Zama. Use at your own risk.</span>
    </footer>
  );
}

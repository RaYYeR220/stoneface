import { HeroTable } from "@/components/landing/HeroTable";
import { Footer } from "@/components/ui/Brand";
import { NETWORK } from "@/lib/network";

export default function Home() {
  const proof =
    NETWORK === "sepolia"
      ? "Live on Sepolia · every card encrypted · showdowns judged blind"
      : "Local network · every card encrypted · showdowns judged blind";
  return (
    <>
      <HeroTable proof={proof} />
      <Footer />
    </>
  );
}

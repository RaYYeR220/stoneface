import { createConfig, http } from "wagmi";
import { injected } from "wagmi/connectors";
import type { Chain } from "viem";
import { chain, RPC_URL } from "./network";

const active: Chain = chain;

/** Only for owning chips with your own wallet; the table itself is played by the session key. */
export const wagmiConfig = createConfig({
  chains: [active],
  connectors: [injected()],
  transports: { [active.id]: http(RPC_URL) },
  ssr: true,
});

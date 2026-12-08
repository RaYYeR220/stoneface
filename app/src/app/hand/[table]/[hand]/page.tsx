import { HandReceipt } from "@/components/receipt/HandReceipt";

export default async function HandPage({ params }: { params: Promise<{ table: string; hand: string }> }) {
  const { table, hand } = await params;
  return <HandReceipt tableId={BigInt(table)} handNo={Number(hand)} />;
}

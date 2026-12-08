import { TableScreen } from "@/components/table/TableScreen";

export default async function TablePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TableScreen id={BigInt(id)} />;
}

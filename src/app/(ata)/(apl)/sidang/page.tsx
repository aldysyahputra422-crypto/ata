import type { Metadata } from "next";
import { SidangJuri } from "./SidangJuri";

export const metadata: Metadata = { title: "Sidang Juri" };

export default function Page() {
  return <SidangJuri />;
}

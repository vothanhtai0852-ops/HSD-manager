import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { verifySessionToken } from "@/lib/session";
import { getCachedUserById } from "@/lib/server-data-cache";
import ScanBarcodeClient from "./ScanBarcodeClient";

export const dynamic = "force-dynamic";

export default async function ScanPage() {
  const jar = await cookies();
  const token = jar.get("hsd_session")?.value;
  if (!token) redirect("/login");
  const session = await verifySessionToken(token);
  if (!session) redirect("/login");
  let user = null;
  try {
    user = await getCachedUserById(session.userId);
  } catch (err) {
    console.error("SCAN_PAGE_USER_ERROR:", err);
  }
  if (
    !user ||
    !user.active ||
    (user.role !== "ADMIN" && user.role !== "MANAGER" && user.role !== "USER")
  ) {
    redirect("/login");
  }
  return <main className="kk-page scan-page"><ScanBarcodeClient username={user.display_name || user.username} userId={user.id} role={user.role} displayName={user.display_name ?? ""} /></main>;
}

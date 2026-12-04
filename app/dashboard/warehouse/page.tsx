import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { verifySessionToken } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase-server";
import WarehouseClient from "./WarehouseClient";
import ModuleMenu from "../ModuleMenu";

export default async function WarehousePage() {
  const token = (await cookies()).get("hsd_session")?.value;
  const session = token ? await verifySessionToken(token) : null;
  if (!session) redirect("/login");
  const { data: user } = await supabaseServer.from("users").select("id, username, role, active, display_name")
    .eq("id", session.userId).maybeSingle();
  if (!user?.active) redirect("/login");
  return <main className="kk-page warehouse-page"><header className="dashboard-module-header warehouse-page-header">
    <div className="warehouse-page-brand"><strong>KINGKONG MART</strong><h1>Kho hàng</h1><p>Quản lý tồn kho dùng chung</p></div>
    <ModuleMenu username={user.username} role={user.role} currentDisplayName={user.display_name ?? ""} />
  </header><WarehouseClient /></main>;
}

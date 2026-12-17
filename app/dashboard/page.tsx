import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { verifySessionToken } from "@/lib/session";
import { warmCatalogSearchIndex } from "@/lib/catalog-search-index";
import { getCachedUserById } from "@/lib/server-data-cache";

import ProductsTable from "./ProductsTable";
import AddProductForm from "./AddProductForm";
import ModuleMenu from "./ModuleMenu";

export default async function DashboardPage() {
  const cookieStore = await cookies();
  const token =
    cookieStore.get(
      "hsd_session"
    )?.value;

  if (!token) {
    redirect("/login");
  }

  const session =
    await verifySessionToken(
      token
    );

  if (!session) {
    redirect("/login");
  }

  let user = null;
  try {
    user = await getCachedUserById(session.userId);
  } catch (err) {
    console.error("DASHBOARD_USER_ERROR:", err);
  }

  if (
    !user ||
    !user.active ||
    (user.role !== "ADMIN" && user.role !== "MANAGER" && user.role !== "USER")
  ) {
    redirect("/login");
  }

  void warmCatalogSearchIndex();

  return (
    <main className="kk-page">
      <header className="dashboard-module-header dashboard-main-header" style={{ marginBottom: "20px", padding: "16px 18px", borderRadius: "14px", background: "linear-gradient(90deg, var(--kk-red) 0%, var(--kk-red-dark) 100%)", boxShadow: "var(--shadow-md)" }}>
        <div style={{ width: "100%", display: "flex", alignItems: "center", minHeight: "62px" }}>
          <div>
            <div style={{ display: "flex", alignItems: "baseline", gap: "14px", flexWrap: "wrap" }}>
              <strong style={{ color: "var(--kk-yellow)", fontSize: "24px", fontWeight: 900 }}>KINGKONG MART</strong>
              <strong style={{ color: "#fff", fontSize: "21px", fontWeight: 900, letterSpacing: "0.05em" }}>AUTO CHECK</strong>
            </div>
            <div style={{ marginTop: "5px", color: "rgba(255,255,255,0.95)", fontSize: "15px", fontWeight: 700 }}>Kiểm soát hạn sử dụng sản phẩm</div>
          </div>
        </div>
        <ModuleMenu username={user.username} role={user.role} currentDisplayName={user.display_name ?? ""} />
      </header>

      <AddProductForm />

      <ProductsTable />
    </main>
  );
}

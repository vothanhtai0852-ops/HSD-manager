import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { verifySessionToken } from "@/lib/session";
import { getCachedUserById } from "@/lib/server-data-cache";

import ModuleMenu from "../ModuleMenu";
import DateCalculatorClient from "./DateCalculatorClient";

export default async function DateCalculatorPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get("hsd_session")?.value;

  if (!token) {
    redirect("/login");
  }

  const session = await verifySessionToken(token);
  if (!session) {
    redirect("/login");
  }

  let user = null;
  try {
    user = await getCachedUserById(session.userId);
  } catch (err) {
    console.error("DATE_CALCULATOR_USER_ERROR:", err);
  }

  if (
    !user ||
    !user.active ||
    (user.role !== "ADMIN" && user.role !== "MANAGER" && user.role !== "USER")
  ) {
    redirect("/login");
  }

  return (
    <main className="kk-page">
      <header
        className="dashboard-module-header dashboard-main-header"
        style={{
          marginBottom: "20px",
          padding: "16px 18px",
          borderRadius: "14px",
          background: "linear-gradient(90deg, var(--kk-red) 0%, var(--kk-red-dark) 100%)",
          boxShadow: "var(--shadow-md)",
        }}
      >
        <div style={{ width: "100%", display: "flex", alignItems: "center", minHeight: "56px" }}>
          <strong style={{ color: "var(--kk-yellow)", fontSize: "24px", fontWeight: 900, letterSpacing: "0.01em" }}>
            KINGKONG MART
          </strong>
        </div>
        <ModuleMenu
          username={user.username}
          role={user.role}
          currentDisplayName={user.display_name ?? ""}
        />
      </header>

      <DateCalculatorClient />
    </main>
  );
}

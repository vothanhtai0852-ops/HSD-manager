import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { supabaseServer } from "@/lib/supabase-server";
import { verifySessionToken } from "@/lib/session";

async function activeActor() {
  const token = (await cookies()).get("hsd_session")?.value;
  if (!token) return null;
  const session = await verifySessionToken(token);
  if (!session) return null;
  const { data } = await supabaseServer.from("users").select("id, username, role, active")
    .eq("id", session.userId).maybeSingle();
  return data?.active ? data : null;
}

export async function GET() {
  try {
    const actor = await activeActor();
    if (!actor) return NextResponse.json({ error: "Vui lòng đăng nhập lại." }, { status: 401 });
    const { data: owners, error: ownersError } = await supabaseServer.from("users")
      .select("id, username, display_name").eq("role", "WAREHOUSE").eq("active", true);
    if (ownersError) throw ownersError;
    const ownerIds = (owners ?? []).map((owner) => owner.id);
    const productsResult = ownerIds.length
      ? await supabaseServer.from("products").select("id, user_id, product_code, product_name, quantity, manufacture_date, expiry_date, note, updated_at")
          .in("user_id", ownerIds).order("product_name", { ascending: true }).limit(2000)
      : { data: [], error: null };
    if (productsResult.error) throw productsResult.error;
    const ownerMap = new Map((owners ?? []).map((owner) => [owner.id, owner.display_name || owner.username]));
    const { data: movements, error: movementsError } = await supabaseServer.from("warehouse_stock_movements")
      .select("id, product_code, product_name, actor_name, quantity_delta, quantity_after, created_at")
      .order("created_at", { ascending: false }).limit(actor.role === "WAREHOUSE" ? 100 : 0);
    if (movementsError) throw movementsError;
    return NextResponse.json({
      products: (productsResult.data ?? []).map((product) => ({ ...product, warehouse: ownerMap.get(product.user_id) ?? "Kho" })),
      movements: movements ?? [],
    });
  } catch (error) {
    console.error("WAREHOUSE_LIST_ERROR:", error);
    return NextResponse.json({ error: "Không tải được dữ liệu kho." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const token = (await cookies()).get("hsd_session")?.value;
    const session = token ? await verifySessionToken(token) : null;
    if (!session) return NextResponse.json({ error: "Vui lòng đăng nhập lại." }, { status: 401 });
    const body = await request.json();
    const productId = typeof body.productId === "string" ? body.productId : "";
    const delta = Number(body.delta);
    if (!productId || !Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 1000000) {
      return NextResponse.json({ error: "Số lượng điều chỉnh không hợp lệ." }, { status: 400 });
    }
    const { data, error } = await supabaseServer.rpc("adjust_warehouse_stock", {
      p_product_id: productId, p_actor_user_id: session.userId, p_delta: delta,
    });
    if (error) {
      console.error("WAREHOUSE_RPC_ADJUST_ERROR:", error);
      if (["PGRST202", "42883", "42P01"].includes(error.code ?? "")) {
        return NextResponse.json({ error: "Thiếu cấu trúc SQL kho. Thêm enum WAREHOUSE rồi chạy migration 014 và 016 trên Supabase." }, { status: 503 });
      }
      if (error.code === "22P02") {
        return NextResponse.json({ error: "Enum user_role chưa có WAREHOUSE. Chạy ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'WAREHOUSE' riêng trước migration 014." }, { status: 503 });
      }
      const message = error.message.includes("INSUFFICIENT_STOCK")
        ? "Số lượng trong kho không đủ để trừ."
        : error.message.includes("WAREHOUSE_PRODUCT_NOT_FOUND")
          ? "Không tìm thấy sản phẩm trong kho."
          : error.message.includes("ACTOR_NOT_FOUND")
            ? "Tài khoản không hoạt động. Hãy đăng nhập lại."
            : "Không cập nhật được số lượng kho.";
      return NextResponse.json({ error: message }, { status: error.message.includes("ACTOR_NOT_FOUND") ? 401 : 400 });
    }
    return NextResponse.json({ success: true, stock: Array.isArray(data) ? data[0] : data });
  } catch (error) {
    console.error("WAREHOUSE_ADJUST_ERROR:", error);
    return NextResponse.json({ error: "Không cập nhật được số lượng kho." }, { status: 500 });
  }
}

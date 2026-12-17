import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase-server";
import { getScanActor, getScanTokenActor } from "@/lib/scan";
import { getCachedUserById } from "@/lib/server-data-cache";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await getScanTokenActor();
  if (auth.error) return auth.error;
  const { actor } = auth;

  const scopeUsersQuery = actor.role === "ADMIN"
    ? supabaseServer.from("users").select("id").eq("active", true)
    : actor.role === "MANAGER"
      ? supabaseServer.from("users").select("id")
          .eq("parent_id", actor.id).eq("role", "USER").eq("active", true)
      : null;

  const userSessionsQuery = actor.role === "USER" || actor.role === "WAREHOUSE"
    ? supabaseServer.from("scan_sessions")
        .select("id, user_id, username_snapshot, status, created_at, completed_at")
        .in("user_id", [actor.id]).order("created_at", { ascending: false }).limit(100)
    : null;

  let currentUser = null;
  let scopeUsersResult: { data: { id: string }[] | null; error: unknown } = { data: [], error: null };
  let userSessionsResult: { data: unknown[] | null; error: unknown } | null = null;

  try {
    const [cachedUser, scopeRes, userSessionsRes] = await Promise.all([
      getCachedUserById(actor.id),
      scopeUsersQuery ?? Promise.resolve({ data: [], error: null }),
      userSessionsQuery ?? Promise.resolve(null),
    ]);
    currentUser = cachedUser;
    scopeUsersResult = scopeRes;
    userSessionsResult = userSessionsRes;
  } catch (error) {
    console.error("SCAN_CURRENT_USER_ERROR", error);
    return NextResponse.json({ error: "Không thể xác minh tài khoản." }, { status: 500 });
  }

  if (!currentUser?.active) {
    return NextResponse.json({ error: "Tài khoản không hoạt động." }, { status: 401 });
  }
  if (currentUser.role !== actor.role) {
    return NextResponse.json({ error: "Quyền tài khoản đã thay đổi. Hãy đăng nhập lại." }, { status: 401 });
  }
  if (scopeUsersResult.error) {
    console.error("SCAN_SCOPE_USERS_ERROR", scopeUsersResult.error);
    return NextResponse.json(
      { error: actor.role === "ADMIN" ? "Không tải được tài khoản." : "Không tải được nhân viên." },
      { status: 500 }
    );
  }

  if (userSessionsResult !== null) {
    if (userSessionsResult.error) {
      console.error("SCAN_LIST_ERROR", userSessionsResult.error);
      return NextResponse.json({ error: "Không tải được lịch sử kiểm hàng." }, { status: 500 });
    }
    return NextResponse.json(
      { sessions: userSessionsResult.data || [] },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  }

  let ownerIds = [actor.id];
  if (actor.role === "ADMIN") {
    ownerIds = (scopeUsersResult.data || []).map((row) => row.id);
  } else if (actor.role === "MANAGER") {
    ownerIds = [...ownerIds, ...(scopeUsersResult.data || []).map((row) => row.id)];
  }

  const { data, error } = await supabaseServer.from("scan_sessions")
    .select("id, user_id, username_snapshot, status, created_at, completed_at")
    .in("user_id", ownerIds).order("created_at", { ascending: false }).limit(100);

  if (error) {
    console.error("SCAN_LIST_ERROR", error);
    return NextResponse.json({ error: "Không tải được lịch sử kiểm hàng." }, { status: 500 });
  }

  return NextResponse.json(
    { sessions: data || [] },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}

export async function POST(request: Request) {
  const auth = await getScanActor();
  if (auth.error) return auth.error;
  const { actor } = auth;

  if (new URL(request.url).searchParams.get("initialize") === "1") {
    const { data: draft, error: draftError } = await supabaseServer.from("scan_sessions")
      .select("id, user_id, username_snapshot, status, created_at, completed_at")
      .eq("user_id", actor.id).eq("status", "DRAFT")
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (draftError) {
      console.error("SCAN_INITIAL_DRAFT_ERROR", draftError);
      return NextResponse.json({ error: "Không tải được phiên kiểm hàng." }, { status: 500 });
    }
    if (draft) {
      const { data: items, error: itemsError } = await supabaseServer.from("scan_items")
        .select("id, product_code, product_name, quantity, note, location_note, created_at, updated_at")
        .eq("session_id", draft.id).order("created_at", { ascending: true });
      if (itemsError) {
        console.error("SCAN_INITIAL_ITEMS_ERROR", itemsError);
        return NextResponse.json({ error: "Không tải được sản phẩm trong phiên." }, { status: 500 });
      }
      return NextResponse.json({ session: draft, sessions: [draft], items: items ?? [] }, { headers: { "Cache-Control": "private, no-store" } });
    }
  }

  const { data, error } = await supabaseServer.from("scan_sessions").insert({
  user_id: actor.id,
  username: actor.username,
  username_snapshot: actor.username,
  status: "DRAFT",
}).select("id, user_id, username_snapshot, status, created_at, completed_at").single();
  if (error) {
    console.error("SCAN_CREATE_ERROR", error);
    return NextResponse.json({ error: "Không tạo được phiên kiểm hàng." }, { status: 500 });
  }
  return NextResponse.json({ session: data, items: [], sessions: [data] }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
}

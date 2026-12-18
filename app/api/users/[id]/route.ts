import { NextResponse } from "next/server";
import { cookies } from "next/headers";

import { supabaseServer } from "@/lib/supabase-server";
import { verifySessionToken } from "@/lib/session";
import { invalidateUserCaches } from "@/lib/server-data-cache";


type UserRole =
  | "ADMIN"
  | "MANAGER"
  | "USER"
 ;


type CurrentUser = {
  id: string;
  username: string;
  role: UserRole;
  active: boolean;
};


type TargetUser = {
  id: string;
  username: string;
  role: UserRole;
  active: boolean;
  parent_id: string | null;
};


// ======================================================
// HELPERS
// ======================================================

function isValidUuid(
  value: string
): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value
  );
}

function isValidUsername(value: string): boolean {
  return /^[A-Za-z0-9._-]{2,50}$/.test(value);
}


function normalizeEmail(
  value: unknown
): string {
  return typeof value === "string"
    ? value.trim().toLowerCase()
    : "";
}


function isValidEmail(
  value: string
): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
    value
  );
}


// ======================================================
// CURRENT USER
// ======================================================

async function getCurrentUser(): Promise<
  | {
      user: CurrentUser;
      error: null;
    }
  | {
      user: null;
      error: NextResponse;
    }
> {
  const cookieStore =
    await cookies();

  const token =
    cookieStore.get(
      "hsd_session"
    )?.value;


  if (!token) {
    return {
      user: null,

      error:
        NextResponse.json(
          {
            error:
              "Chưa đăng nhập.",
          },
          {
            status: 401,
          }
        ),
    };
  }


  const session =
    await verifySessionToken(
      token
    );


  if (!session) {
    return {
      user: null,

      error:
        NextResponse.json(
          {
            error:
              "Phiên đăng nhập không hợp lệ.",
          },
          {
            status: 401,
          }
        ),
    };
  }


  const {
    data,
    error,
  } = await supabaseServer
    .from("users")
    .select(`
      id,
      username,
      role,
      active
    `)
    .eq(
      "id",
      session.userId
    )
    .maybeSingle();


  if (error) {
    console.error(
      "USER_EMAIL_CURRENT_USER_ERROR:",
      error
    );

    return {
      user: null,

      error:
        NextResponse.json(
          {
            error:
              "Không thể kiểm tra tài khoản.",
          },
          {
            status: 500,
          }
        ),
    };
  }


  if (
    !data ||
    !data.active
  ) {
    return {
      user: null,

      error:
        NextResponse.json(
          {
            error:
              "Tài khoản không hợp lệ.",
          },
          {
            status: 401,
          }
        ),
    };
  }


  return {
    user:
      data as CurrentUser,

    error: null,
  };
}


// ======================================================
// TARGET USER
// ======================================================

async function getTargetUser(
  id: string
): Promise<TargetUser | null> {
  const {
    data,
    error,
  } = await supabaseServer
    .from("users")
    .select(`
      id,
      username,
      role,
      active,
      parent_id
    `)
    .eq(
      "id",
      id
    )
    .maybeSingle();


  if (error) {
    console.error(
      "USER_EMAIL_TARGET_ERROR:",
      error
    );

    throw new Error(
      "Không thể tải tài khoản."
    );
  }


  return data as
    | TargetUser
    | null;
}


// ======================================================
// POST
// THÊM EMAIL CHO USER
// ======================================================

export async function POST(
  request: Request,

  context: {
    params: Promise<{
      id: string;
    }>;
  }
) {
  try {
    // ==================================================
    // ID
    // ==================================================

    const {
      id,
    } =
      await context.params;


    if (!isValidUuid(id)) {
      return NextResponse.json(
        {
          error:
            "ID tài khoản không hợp lệ.",
        },
        {
          status: 400,
        }
      );
    }


    // ==================================================
    // CURRENT USER
    // ==================================================

    const auth =
      await getCurrentUser();


    if (auth.error) {
      return auth.error;
    }


    const currentUser =
      auth.user;


    // ==================================================
    // TARGET USER
    // ==================================================

    const targetUser =
      await getTargetUser(
        id
      );


    if (!targetUser) {
      return NextResponse.json(
        {
          error:
            "Tài khoản không tồn tại.",
        },
        {
          status: 404,
        }
      );
    }


    // ==================================================
    // PERMISSION
    // ==================================================

    const isAdmin =
      currentUser.role ===
      "ADMIN";


    const isManager =
      currentUser.role ===
      "MANAGER";


    const isManagedEmployee =
      isManager &&
      targetUser.role ===
        "USER" &&
      targetUser.parent_id ===
        currentUser.id;


    if (
      !isAdmin &&
      !isManagedEmployee
    ) {
      return NextResponse.json(
        {
          error:
            "Bạn không có quyền quản lý email của tài khoản này.",
        },
        {
          status: 403,
        }
      );
    }


    // ==================================================
    // BODY
    // ==================================================

    const body =
      await request.json();


    const email =
      normalizeEmail(
        body.email
      );


    if (
      !email ||
      !isValidEmail(email)
    ) {
      return NextResponse.json(
        {
          error:
            "Email không hợp lệ.",
        },
        {
          status: 400,
        }
      );
    }


    // ==================================================
    // CHECK EMAIL ĐÃ TỒN TẠI
    // ==================================================

    const {
      data:
        existingEmail,

      error:
        existingEmailError,
    } = await supabaseServer
      .from("user_emails")
      .select(`
        id,
        user_id,
        email
      `)
      .ilike(
        "email",
        email
      )
      .limit(1)
      .maybeSingle();


    if (
      existingEmailError
    ) {
      console.error(
        "ADD_USER_EMAIL_CHECK_ERROR:",
        existingEmailError
      );

      return NextResponse.json(
        {
          error:
            "Không thể kiểm tra Email.",
        },
        {
          status: 500,
        }
      );
    }


    if (existingEmail) {
      return NextResponse.json(
        {
          error:
            existingEmail
              .user_id === id
              ? "Email này đã có trong tài khoản."
              : "Email này đang được sử dụng bởi tài khoản khác.",
        },
        {
          status: 409,
        }
      );
    }


    // ==================================================
    // KIỂM TRA USER ĐÃ CÓ EMAIL CHƯA
    // ==================================================

    const {
      data:
        currentEmails,

      error:
        currentEmailsError,
    } = await supabaseServer
      .from("user_emails")
      .select(`
        id,
        is_primary
      `)
      .eq(
        "user_id",
        id
      );


    if (
      currentEmailsError
    ) {
      console.error(
        "ADD_USER_EMAIL_LIST_ERROR:",
        currentEmailsError
      );

      return NextResponse.json(
        {
          error:
            "Không thể kiểm tra danh sách Email.",
        },
        {
          status: 500,
        }
      );
    }


    const isFirstEmail =
      (currentEmails ?? [])
        .length === 0;


    // ==================================================
    // INSERT EMAIL
    // ==================================================

    const {
      data: newEmail,
      error: insertError,
    } = await supabaseServer
      .from("user_emails")
      .insert({
        user_id:
          id,

        email,

        active:
          true,

        is_primary:
          isFirstEmail,
      })
      .select(`
        id,
        email,
        active,
        is_primary
      `)
      .single();


    if (insertError) {
      console.error(
        "ADD_USER_EMAIL_ERROR:",
        insertError
      );

      return NextResponse.json(
        {
          error:
            "Không thể thêm Email.",
        },
        {
          status: 500,
        }
      );
    }


    invalidateUserCaches(id);

    // ==================================================
    // RESPONSE
    // ==================================================

    return NextResponse.json(
      {
        success: true,

        message:
          "Thêm Email thành công.",

        email: {
          id:
            newEmail.id,

          email:
            newEmail.email,

          active:
            newEmail.active,

          isPrimary:
            newEmail.is_primary,
        },
      },
      {
        status: 201,
      }
    );
  } catch (error) {
    console.error(
      "ADD_USER_EMAIL_ROUTE_ERROR:",
      error
    );


    return NextResponse.json(
      {
        error:
          "Có lỗi xảy ra khi thêm Email.",
      },
      {
        status: 500,
      }
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getCurrentUser();
    if (auth.error) return auth.error;

    if (auth.user.role !== "ADMIN") {
      return NextResponse.json(
        { error: "Chỉ ADMIN mới có quyền xóa tài khoản." },
        { status: 403 }
      );
    }

    const { id } = await context.params;
    if (!isValidUuid(id)) {
      return NextResponse.json(
        { error: "ID tài khoản không hợp lệ." },
        { status: 400 }
      );
    }

    const { data, error } = await supabaseServer.rpc(
      "admin_delete_user_account",
      {
        p_admin_user_id: auth.user.id,
        p_target_user_id: id,
      }
    );

    if (error) {
      if (error.code === "PGRST202") {
        console.error("ADMIN_DELETE_USER_RPC_NOT_FOUND:", error);
        const rpcDetails = error.details || error.hint;
        return NextResponse.json(
          { error: `Supabase Data API ch\u01b0a nh\u1eadn h\u00e0m x\u00f3a t\u00e0i kho\u1ea3n. Ki\u1ec3m tra migration 011, ch\u1eef k\u00fd h\u00e0m v\u00e0 project Supabase.${rpcDetails ? ` Chi ti\u1ebft: ${rpcDetails}` : ""}` },
          { status: 503 }
        );
      }

      if (error.message.includes("TARGET_NOT_FOUND")) {
        return NextResponse.json(
          { error: "Tài khoản không tồn tại hoặc không thuộc USER/MANAGER." },
          { status: 404 }
        );
      }
      if (error.message.includes("ADMIN_REQUIRED")) {
        return NextResponse.json(
          { error: "Chỉ ADMIN đang hoạt động mới có quyền xóa tài khoản." },
          { status: 403 }
        );
      }
      console.error("ADMIN_DELETE_USER_ERROR:", error);
      return NextResponse.json(
        { error: `Không thể xóa tài khoản và dữ liệu liên quan (mã DB: ${error.code || "unknown"}).` },
        { status: error.code === "23503" ? 409 : 500 }
      );
    }

    invalidateUserCaches(id);

    return NextResponse.json({
      success: true,
      message: `Đã xóa tài khoản ${data}.`,
    });
  } catch (error) {
    console.error("ADMIN_DELETE_USER_ROUTE_ERROR:", error);
    return NextResponse.json(
      { error: "Có lỗi xảy ra khi xóa tài khoản." },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getCurrentUser();
    if (auth.error) return auth.error;

    if (auth.user.role !== "ADMIN") {
      return NextResponse.json(
        { error: "Chỉ ADMIN mới có quyền cập nhật tài khoản." },
        { status: 403 }
      );
    }

    const { id } = await context.params;
    if (!isValidUuid(id)) {
      return NextResponse.json(
        { error: "ID tài khoản không hợp lệ." },
        { status: 400 }
      );
    }

    const body = await request.json();
    const username = typeof body.username === "string" ? body.username.trim() : "";
    const displayName = typeof body.displayName === "string" ? body.displayName.trim() || null : null;
    const role = typeof body.role === "string" ? body.role.trim().toUpperCase() as UserRole : "";
    const active = body.active;
    const parentUsername = typeof body.parentUsername === "string" ? body.parentUsername.trim() : "";

    if (!isValidUsername(username)) {
      return NextResponse.json(
        { error: "Username không hợp lệ." },
        { status: 400 }
      );
    }
    if (role !== "ADMIN" && role !== "MANAGER" && role !== "USER") {
      return NextResponse.json({ error: "Role không hợp lệ." }, { status: 400 });
    }
    if (typeof active !== "boolean") {
      return NextResponse.json({ error: "Trạng thái Active không hợp lệ." }, { status: 400 });
    }
    if (id === auth.user.id && !active) {
      return NextResponse.json({ error: "Không thể vô hiệu hóa tài khoản của chính mình." }, { status: 400 });
    }

    const { data: existingUser, error: existingUserError } = await supabaseServer
      .from("users")
      .select("id")
      .eq("id", id)
      .maybeSingle();
    if (existingUserError) {
      console.error("UPDATE_USER_TARGET_ERROR:", existingUserError);
      return NextResponse.json({ error: "Không thể kiểm tra tài khoản." }, { status: 500 });
    }
    if (!existingUser) {
      return NextResponse.json({ error: "Tài khoản không tồn tại." }, { status: 404 });
    }

    const { data: duplicateUsername, error: usernameError } = await supabaseServer
      .from("users")
      .select("id")
      .ilike("username", username)
      .neq("id", id)
      .maybeSingle();
    if (usernameError) {
      console.error("UPDATE_USER_USERNAME_CHECK_ERROR:", usernameError);
      return NextResponse.json({ error: "Không thể kiểm tra Username." }, { status: 500 });
    }
    if (duplicateUsername) {
      return NextResponse.json({ error: "Username đã tồn tại." }, { status: 409 });
    }

    let parentId: string | null = null;
    if (role === "USER" && parentUsername) {
      const { data: parent, error: parentError } = await supabaseServer
        .from("users")
        .select("id, role, active")
        .ilike("username", parentUsername)
        .maybeSingle();
      if (parentError) {
        console.error("UPDATE_USER_PARENT_ERROR:", parentError);
        return NextResponse.json({ error: "Không thể kiểm tra Manager." }, { status: 500 });
      }
      if (!parent || !parent.active || parent.role !== "MANAGER" || parent.id === id) {
        return NextResponse.json({ error: "Manager không tồn tại hoặc không hợp lệ." }, { status: 400 });
      }
      parentId = parent.id;
    }

    const { data: updatedUser, error: updateError } = await supabaseServer
      .from("users")
      .update({
        username,
        display_name: displayName,
        role,
        active,
        parent_id: role === "USER" ? parentId : null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .select("id, username, display_name, role, active, parent_id, updated_at")
      .single();

    if (updateError) {
      console.error("UPDATE_USER_DATABASE_ERROR:", updateError);
      return NextResponse.json(
        { error: updateError.code === "23505" ? "Username đã tồn tại." : "Không thể cập nhật tài khoản." },
        { status: updateError.code === "23505" ? 409 : 500 }
      );
    }

    invalidateUserCaches(id);
    return NextResponse.json({
      success: true,
      message: "Cập nhật tài khoản thành công.",
      user: updatedUser,
    });
  } catch (error) {
    console.error("UPDATE_USER_ROUTE_ERROR:", error);
    return NextResponse.json({ error: "Có lỗi xảy ra khi cập nhật tài khoản." }, { status: 500 });
  }
}

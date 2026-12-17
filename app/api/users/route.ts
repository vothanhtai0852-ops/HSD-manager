import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import bcrypt from "bcryptjs";

import { supabaseServer } from "@/lib/supabase-server";
import { verifySessionToken } from "@/lib/session";
import {
  getCachedUserById,
  getCachedUsersList,
  invalidateUserCaches,
} from "@/lib/server-data-cache";

// ======================================================
// TYPES
// ======================================================

type UserRole =
  | "ADMIN"
  | "MANAGER"
  | "USER";

type CurrentUser = {
  id: string;
  username: string;
  role: UserRole;
  active: boolean;
};

type UserRow = {
  id: string;
  username: string;
  role: UserRole;
  active: boolean;
  auth_mode: "FIXED" | "GOOGLE";
  parent_id: string | null;
  display_name: string | null;
  created_at: string;
  updated_at: string;
};

type UserEmailRow = {
  id: string;
  user_id: string;
  email: string;
  active: boolean;
  is_primary: boolean;
};

// ======================================================
// HELPERS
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

      error: NextResponse.json(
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

      error: NextResponse.json(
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

  let currentUser = null;
  try {
    currentUser = await getCachedUserById(session.userId);
  } catch (userError) {
    console.error(
      "USERS_CURRENT_USER_ERROR:",
      userError
    );

    return {
      user: null,

      error: NextResponse.json(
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
    !currentUser ||
    !currentUser.active
  ) {
    return {
      user: null,

      error: NextResponse.json(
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
      currentUser as CurrentUser,

    error: null,
  };
}

function normalizeText(
  value: unknown
): string {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function normalizeOptionalText(
  value: unknown
): string | null {
  const text =
    normalizeText(value);

  return text || null;
}

function isValidEmail(
  value: string
): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
    value
  );
}

function isValidUsername(
  value: string
): boolean {
  return /^[A-Za-z0-9._-]{2,50}$/.test(
    value
  );
}

// ======================================================
// GET
// DANH SÁCH TÀI KHOẢN
// ======================================================

export async function GET() {
  const requestStartedAt = performance.now();
  const authStartedAt = performance.now();
  try {
    const auth =
      await getCurrentUser();
    const authDurationMs = performance.now() - authStartedAt;

    if (auth.error) {
      return auth.error;
    }

    const currentUser =
      auth.user;

    const scopeKey = `${currentUser.role}:${currentUser.role === "ADMIN" ? "ALL" : currentUser.id}`;
    const relationsStartedAt = performance.now();

    const { data: result, cacheHit } = await getCachedUsersList(scopeKey, async () => {
      let users: UserRow[] = [];
      let prefetchedEmails: UserEmailRow[] | null = null;

      if (currentUser.role === "ADMIN") {
        const [usersRes, emailsRes] = await Promise.all([
          supabaseServer
            .from("users")
            .select(
              `
                id,
                username,
                role,
                active,
                auth_mode,
                parent_id,
                display_name,
                created_at,
                updated_at
              `
            )
            .order("username", { ascending: true }),
          supabaseServer
            .from("user_emails")
            .select("id, user_id, email, active, is_primary")
            .order("is_primary", { ascending: false }),
        ]);

        if (usersRes.error) {
          console.error("USERS_LIST_ADMIN_ERROR:", usersRes.error);
          throw new Error("Không thể tải danh sách tài khoản.");
        }
        if (emailsRes.error) {
          console.error("USERS_EMAILS_ERROR:", emailsRes.error);
          throw new Error("Không thể tải email tài khoản.");
        }

        users = (usersRes.data ?? []) as UserRow[];
        prefetchedEmails = (emailsRes.data ?? []) as UserEmailRow[];
      } else if (currentUser.role === "MANAGER") {
        const [employeeResult, selfResult] = await Promise.all([
          supabaseServer
            .from("users")
            .select(`
              id,
              username,
              role,
              active,
              auth_mode,
              parent_id,
              display_name,
              created_at,
              updated_at
            `)
            .eq("parent_id", currentUser.id)
            .eq("role", "USER")
            .eq("active", true)
            .order("username", { ascending: true }),
          supabaseServer
            .from("users")
            .select(`
              id,
              username,
              role,
              active,
              auth_mode,
              parent_id,
              display_name,
              created_at,
              updated_at
            `)
            .eq("id", currentUser.id)
            .single(),
        ]);

        if (employeeResult.error) {
          console.error("USERS_LIST_MANAGER_ERROR:", employeeResult.error);
          throw new Error("Không thể tải danh sách nhân viên.");
        }

        if (selfResult.error) {
          console.error("USERS_MANAGER_SELF_ERROR:", selfResult.error);
          throw new Error("Không thể tải thông tin tài khoản.");
        }

        users = [
          selfResult.data as UserRow,
          ...((employeeResult.data ?? []) as UserRow[]),
        ];
      } else {
        const { data, error } = await supabaseServer
          .from("users")
          .select(
            `
              id,
              username,
              role,
              active,
              auth_mode,
              parent_id,
              display_name,
              created_at,
              updated_at
            `
          )
          .eq("id", currentUser.id)
          .single();

        if (error) {
          console.error("USERS_LIST_USER_ERROR:", error);
          throw new Error("Không thể tải thông tin tài khoản.");
        }

        users = [data as UserRow];
      }

      const userIds = users.map((user) => user.id);
      const parentIds = [
        ...new Set(
          users
            .map((user) => user.parent_id)
            .filter((value): value is string => Boolean(value))
        ),
      ];

      const usersById = new Map(users.map((user) => [user.id, user]));
      const missingParentIds = parentIds.filter((id) => !usersById.has(id));

      const [emailResult, parentResult] = await Promise.all([
        prefetchedEmails !== null
          ? Promise.resolve({ data: prefetchedEmails, error: null })
          : userIds.length > 0
            ? supabaseServer
                .from("user_emails")
                .select("id, user_id, email, active, is_primary")
                .in("user_id", userIds)
                .order("is_primary", { ascending: false })
            : Promise.resolve({ data: [], error: null }),
        missingParentIds.length > 0
          ? supabaseServer
              .from("users")
              .select("id, username, display_name")
              .in("id", missingParentIds)
          : Promise.resolve({ data: [], error: null }),
      ]);

      if (emailResult.error) {
        console.error("USERS_EMAILS_ERROR:", emailResult.error);
        throw new Error("Không thể tải email tài khoản.");
      }

      if (parentResult.error) {
        console.error("USERS_PARENTS_ERROR:", parentResult.error);
        throw new Error("Không thể tải thông tin quản lý.");
      }

      const emails = (emailResult.data ?? []) as UserEmailRow[];
      const emailsByUserId = new Map<string, UserEmailRow[]>();
      for (const email of emails) {
        const rows = emailsByUserId.get(email.user_id) ?? [];
        rows.push(email);
        emailsByUserId.set(email.user_id, rows);
      }

      const parentMap = new Map<
        string,
        { username: string; display_name: string | null }
      >();

      for (const user of usersById.values()) {
        parentMap.set(user.id, {
          username: user.username,
          display_name: user.display_name,
        });
      }

      for (const parent of parentResult.data ?? []) {
        parentMap.set(parent.id, {
          username: parent.username,
          display_name: parent.display_name,
        });
      }

      return users.map((user) => {
        const userEmails = emailsByUserId.get(user.id) ?? [];
        const parent = user.parent_id
          ? parentMap.get(user.parent_id) ?? null
          : null;

        return {
          id: user.id,
          username: user.username,
          displayName: user.display_name,
          role: user.role,
          active: user.active,
          authMode: user.auth_mode,
          parentId: user.parent_id,
          parent,
          emails: userEmails.map((email) => ({
            id: email.id,
            email: email.email,
            active: email.active,
            isPrimary: email.is_primary,
          })),
          createdAt: user.created_at,
          updatedAt: user.updated_at,
        };
      });
    });

    return NextResponse.json({
      success: true,

      currentUser: {
        id: currentUser.id,
        username: currentUser.username,
        role: currentUser.role,
      },

      canCreateUsers: currentUser.role === "ADMIN",

      users: result,
    }, {
      headers: {
        "X-Users-Cache": cacheHit ? "hit" : "miss",
        "Server-Timing":
          `auth;dur=${authDurationMs.toFixed(1)}, relations;dur=${(performance.now() - relationsStartedAt).toFixed(1)}, total;dur=${(performance.now() - requestStartedAt).toFixed(1)}`,
      },
    });
  } catch (error) {
    console.error(
      "USERS_GET_ERROR:",
      error
    );

    return NextResponse.json(
      {
        error:
          "Có lỗi xảy ra khi tải tài khoản.",
      },
      {
        status: 500,
      }
    );
  }
}

// ======================================================
// POST
// THÊM TÀI KHOẢN
// CHỈ ADMIN
// ======================================================

export async function POST(
  request: Request
) {
  try {
    const auth =
      await getCurrentUser();

    if (auth.error) {
      return auth.error;
    }

    const currentUser =
      auth.user;

    // ==================================================
    // PERMISSION
    // ==================================================

    if (
      currentUser.role !== "ADMIN"
    ) {
      return NextResponse.json(
        {
          error:
            "Chỉ ADMIN mới có quyền thêm tài khoản.",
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

    const username =
      normalizeText(
        body.username
      );

    const displayName =
      normalizeOptionalText(
        body.displayName
      );

    const email =
      normalizeText(
        body.email
      ).toLowerCase();
    const hasEmail = email.length > 0;

    const password =
      typeof body.password ===
      "string"
        ? body.password
        : "";

    const role =
      normalizeText(
        body.role
      ).toUpperCase() as UserRole;

    const parentUsername =
      normalizeOptionalText(
        body.parentUsername
      );

    const active =
      typeof body.active ===
      "boolean"
        ? body.active
        : true;

    // ==================================================
    // VALIDATE USERNAME
    // ==================================================

    if (!username) {
      return NextResponse.json(
        {
          error:
            "Vui lòng nhập Username.",
        },
        {
          status: 400,
        }
      );
    }

    if (
      !isValidUsername(
        username
      )
    ) {
      return NextResponse.json(
        {
          error:
            "Username chỉ được dùng chữ, số, dấu chấm, gạch dưới hoặc gạch ngang.",
        },
        {
          status: 400,
        }
      );
    }

    // ==================================================
    // VALIDATE ROLE
    // ==================================================

    if (
      role !== "ADMIN" &&
      role !== "MANAGER" &&
      role !== "USER"
    ) {
      return NextResponse.json(
        {
          error:
            "Role không hợp lệ.",
        },
        {
          status: 400,
        }
      );
    }

    // ==================================================
    // VALIDATE EMAIL
    // ==================================================

    if (hasEmail && !isValidEmail(email)) {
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
    // VALIDATE PASSWORD
    // ==================================================

    if (
      password.length < 8
    ) {
      return NextResponse.json(
        {
          error:
            "Mật khẩu phải có ít nhất 8 ký tự.",
        },
        {
          status: 400,
        }
      );
    }

    // ==================================================
    // CHECK USERNAME
    // ==================================================

    const {
      data: existingUsername,
      error: usernameError,
    } = await supabaseServer
      .from("users")
      .select("id")
      .ilike(
        "username",
        username
      )
      .maybeSingle();

    if (usernameError) {
      console.error(
        "CREATE_USER_USERNAME_ERROR:",
        usernameError
      );

      return NextResponse.json(
        {
          error:
            "Không thể kiểm tra Username.",
        },
        {
          status: 500,
        }
      );
    }

    if (
      existingUsername
    ) {
      return NextResponse.json(
        {
          error:
            "Username đã tồn tại.",
        },
        {
          status: 409,
        }
      );
    }

    // ==================================================
    // CHECK EMAIL
    // ==================================================

    const { data: existingEmail, error: existingEmailError } = hasEmail
      ? await supabaseServer.from("user_emails").select("id").ilike("email", email).maybeSingle()
      : { data: null, error: null };

    if (
      existingEmailError
    ) {
      console.error(
        "CREATE_USER_EMAIL_CHECK_ERROR:",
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
            "Email đã được sử dụng.",
        },
        {
          status: 409,
        }
      );
    }

    // ==================================================
    // PARENT MANAGER
    // ==================================================

    let parentId:
      | string
      | null = null;

    if (
      role === "USER" &&
      parentUsername
    ) {
      const {
        data: parent,
        error: parentError,
      } = await supabaseServer
        .from("users")
        .select(
          `
            id,
            role,
            active
          `
        )
        .ilike(
          "username",
          parentUsername
        )
        .maybeSingle();

      if (parentError) {
        console.error(
          "CREATE_USER_PARENT_ERROR:",
          parentError
        );

        return NextResponse.json(
          {
            error:
              "Không thể kiểm tra Manager.",
          },
          {
            status: 500,
          }
        );
      }

      if (
        !parent ||
        !parent.active ||
        parent.role !==
          "MANAGER"
      ) {
        return NextResponse.json(
          {
            error:
              "Manager không tồn tại hoặc không hợp lệ.",
          },
          {
            status: 400,
          }
        );
      }

      parentId =
        parent.id;
    }

    // ADMIN / MANAGER
    // không có parent.

    if (
      role !== "USER"
    ) {
      parentId = null;
    }

    // ==================================================
    // HASH PASSWORD
    // ==================================================

    const passwordHash =
      await bcrypt.hash(
        password,
        12
      );

    // ==================================================
    // CREATE USER
    // ==================================================

    const {
      data: newUser,
      error: createUserError,
    } = await supabaseServer
      .from("users")
      .insert({
        username,

        password_hash:
          passwordHash,

        role,

        active,

        auth_mode:
          "FIXED",

        parent_id:
          parentId,

        display_name:
          displayName,
      })
      .select(
        `
          id,
          username,
          role,
          active,
          auth_mode,
          parent_id,
          display_name,
          created_at,
          updated_at
        `
      )
      .single();

    if (createUserError) {
      console.error(
        "CREATE_USER_DATABASE_ERROR:",
        createUserError
      );

      return NextResponse.json(
        {
          error:
            "Không thể tạo tài khoản.",
        },
        {
          status: 500,
        }
      );
    }

    // ==================================================
    // CREATE PRIMARY EMAIL
    // ==================================================

    const { data: newEmail, error: createEmailError } = hasEmail
      ? await supabaseServer.from("user_emails").insert({ user_id: newUser.id, email, active: true, is_primary: true }).select("id, email, active, is_primary").single()
      : { data: null, error: null };

    if (createEmailError) {
      console.error(
        "CREATE_USER_EMAIL_ERROR:",
        createEmailError
      );

      // Rollback tài khoản vừa tạo
      // nếu tạo email thất bại.

      const {
        error: rollbackError,
      } = await supabaseServer
        .from("users")
        .delete()
        .eq(
          "id",
          newUser.id
        );

      if (rollbackError) {
        console.error(
          "CREATE_USER_ROLLBACK_ERROR:",
          rollbackError
        );
      }

      return NextResponse.json(
        {
          error:
            "Không thể tạo email cho tài khoản.",
        },
        {
          status: 500,
        }
      );
    }

    invalidateUserCaches();

    // ==================================================
    // RESPONSE
    // ==================================================

    return NextResponse.json(
      {
        success: true,

        message:
          "Tạo tài khoản thành công.",

        user: {
          id:
            newUser.id,

          username:
            newUser.username,

          displayName:
            newUser.display_name,

          role:
            newUser.role,

          active:
            newUser.active,

          authMode:
            newUser.auth_mode,

          parentId:
            newUser.parent_id,

          email: newEmail ? {
            id: newEmail.id,
            email: newEmail.email,
            active: newEmail.active,
            isPrimary: newEmail.is_primary,
          } : null,
        },
      },
      {
        status: 201,
      }
    );
  } catch (error) {
    console.error(
      "USERS_POST_ERROR:",
      error
    );

    return NextResponse.json(
      {
        error:
          "Có lỗi xảy ra khi tạo tài khoản.",
      },
      {
        status: 500,
      }
    );
  }
}

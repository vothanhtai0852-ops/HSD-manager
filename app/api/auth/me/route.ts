import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { verifySessionToken } from "@/lib/session";
import { getCachedUserById } from "@/lib/server-data-cache";

export async function GET() {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get("hsd_session")?.value;

    if (!token) {
      return NextResponse.json(
        { authenticated: false },
        { status: 401 }
      );
    }

    const session = await verifySessionToken(token);

    if (!session) {
      return NextResponse.json(
        { authenticated: false },
        { status: 401 }
      );
    }

    const user = await getCachedUserById(session.userId);

    if (!user || !user.active) {
      return NextResponse.json(
        { authenticated: false },
        { status: 401 }
      );
    }

    return NextResponse.json({
      authenticated: true,
      user: {
        id: user.id,
        username: user.username,
        displayName: user.display_name,
        role: user.role,
      },
    });
  } catch (error) {
    console.error("ME_ERROR:", error);

    return NextResponse.json(
      { error: "Có lỗi xảy ra khi kiểm tra phiên đăng nhập." },
      { status: 500 }
    );
  }
}
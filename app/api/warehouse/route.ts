import { NextResponse } from "next/server";

export function GET() {
  return NextResponse.json({ error: "Module kho hàng đã được gỡ bỏ." }, { status: 410 });
}

export function POST() {
  return NextResponse.json({ error: "Module kho hàng đã được gỡ bỏ." }, { status: 410 });
}

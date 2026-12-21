import { NextResponse } from "next/server";

export async function GET(request: Request) {
  return NextResponse.redirect(
    new URL("/owner/facebook?facebook=This connection uses the business system-user token; Facebook Login callback is no longer used.", request.url)
  );
}

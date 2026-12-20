import { NextResponse } from "next/server";
import { checkAccess, login, logout, sessionCookie, ttl, authenticated, sameOrigin } from "@/lib/guard";
export const dynamic = "force-dynamic";
function cookie(id: string) {
  const res = NextResponse.json({ authenticated: !!id }, { headers: { "Cache-Control": "no-store" } });
  res.cookies.set(sessionCookie, id, {
    path: "/",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    maxAge: id ? ttl : 0,
  });
  return res;
}
export async function GET(req: Request) {
  return Response.json(
    { authenticated: await authenticated(req).catch(() => false) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
export async function POST(req: Request) {
  const gate = await checkAccess(req, "session");
  if (gate) return gate;
  try {
    const { code } = await req.json();
    const id = await login(code);
    return id ? cookie(id) : Response.json({ error: "Check your access code." }, { status: 401 });
  } catch {
    return Response.json({ error: "Sign-in unavailable." }, { status: 503 });
  }
}
export async function DELETE(req: Request) {
  if (!sameOrigin(req)) return new Response(null, { status: 403 });
  await logout(req);
  return cookie("");
}

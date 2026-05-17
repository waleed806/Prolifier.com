const ALLOWED_IPS = new Set(["157.48.6.81", "117.96.40.217"]);

export default function middleware(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for");
  const ip = forwarded ? forwarded.split(",")[0].trim() : request.headers.get("x-real-ip") ?? "";

  if (!ALLOWED_IPS.has(ip)) {
    return Response.redirect("https://prolifier.com", 302);
  }
}

export const config = {
  matcher: "/(.*)",
};

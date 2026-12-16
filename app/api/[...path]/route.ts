import { env } from "cloudflare:workers";
import { handleApi } from "@/lib/wall/service";

export const dynamic = "force-dynamic";
async function route(request: Request) {
  return handleApi(request, env);
}
export const GET = route;
export const POST = route;

import { marknetRoute } from "@markbase/docs/handlers";

export const runtime = "nodejs";
// A sender may wait for its answer, as A2A has it by default.
export const maxDuration = 60;

// The addresses of an account's agents. Who may reach one is the router's to
// say, and nobody is refused in a way that says there is something here.
export const GET = marknetRoute;
export const POST = marknetRoute;

import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { cache } from "react";
import { redirect } from "next/navigation";
import { db } from "@/server/db";
import { loginSchema } from "@/lib/validations/user";
import { resolveCtxForUser, type Ctx } from "./ctx";
import { DUMMY_PASSWORD_HASH } from "./secret";

export type { Ctx };

declare module "next-auth" {
  // The session says only WHO signed in. Role, farm and active status are read from the database
  // on every request (resolveCtxForUser), never from the token, which can be 30 days old.
  interface Session {
    user: {
      id: string;
      name: string;
      email: string;
    };
  }
}

// TODO(rate limiting): sign-in, join-code and signup attempts are not rate limited. That needs
// shared infrastructure (a store that survives restarts and serverless instances), which the owner
// has deferred. Do not add a per-process in-memory counter: it gives a false sense of safety.

export const { handlers, signIn, signOut, auth } = NextAuth({
  session: { strategy: "jwt", maxAge: 30 * 24 * 60 * 60 },
  pages: { signIn: "/login" },
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
      authorize: async (credentials) => {
        const parsed = loginSchema.safeParse(credentials);
        if (!parsed.success) return null;
        const user = await db.user.findUnique({ where: { email: parsed.data.email } });
        const usable = !!user && user.isActive;
        // Always run exactly one bcrypt compare, whatever the lookup found.
        const valid = await bcrypt.compare(
          parsed.data.password,
          usable ? user.passwordHash : DUMMY_PASSWORD_HASH,
        );
        if (!usable || !valid) return null;
        await db.auditLog.create({
          data: {
            farmId: user.farmId,
            userId: user.id,
            action: "LOGIN",
            entityType: "User",
            entityId: user.id,
            summary: `${user.name} signed in`,
          },
        });
        return { id: user.id, email: user.email, name: user.name };
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user?.id) token.userId = user.id;
      return token;
    },
    session({ session, token }) {
      session.user.id = (token.userId ?? token.sub) as string;
      return session;
    },
  },
});

/**
 * Resolve the authenticated service context or throw Error("UNAUTHENTICATED"). Call at the top of
 * every server action and route handler. Reads the user from the database on EVERY call: this one
 * is deliberately not cached, so an action always sees a role change made a moment ago (even by
 * the same request).
 */
export async function requireCtx(): Promise<Ctx> {
  const session = await auth();
  return resolveCtxForUser(session?.user?.id);
}

// One lookup per page render. The (app) layout and the page both ask who the user is; React's
// cache() makes the second ask reuse the first answer. It is scoped to ONE render pass of ONE
// request (Next docs: "React.cache is scoped to the current request only"), never shared between
// requests, so a role change or deactivation is picked up on the very next request.
const ctxForRender = cache(() => requireCtx());

/**
 * For pages and layouts: same as requireCtx (same database read), but a signed-out or deactivated
 * user is sent to /login instead of throwing, and the layout plus the page share one lookup.
 * Server actions and route handlers must keep using requireCtx().
 */
export async function requireCtxOrRedirect(): Promise<Ctx> {
  try {
    return await ctxForRender();
  } catch (e) {
    if (e instanceof Error && e.message === "UNAUTHENTICATED") redirect("/login");
    throw e;
  }
}

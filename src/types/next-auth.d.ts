import 'next-auth';
import 'next-auth/jwt';

declare module 'next-auth' {
  interface Session {
    /** Only the identity: the role is read from users/{oid}.json on each request. */
    user: { oid: string; email: string; name?: string | null; image?: string | null };
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    oid?: string;
  }
}

import NextAuth from 'next-auth';
import { authConfig } from './auth.config';

// First gate only: signed-out page visits go to /signin, signed-out API calls get 401.
export default NextAuth(authConfig).auth;

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|svg|ico|jpg|webp)$).*)'],
};

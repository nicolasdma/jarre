import { redirect } from 'next/navigation';

/** Login is Google only (plan 2.3): there is no password to create or recover. */
export default function Page() {
  redirect('/login');
}

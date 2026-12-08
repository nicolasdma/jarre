'use client';

import { useRouter } from 'next/navigation';
import { useAuth } from '@/auth/client';

export function LogoutButton({ label = 'Logout' }: { label?: string }) {
  const router = useRouter();
  const { signOut } = useAuth();

  const handleLogout = async () => {
    await signOut();
    router.push('/');
    router.refresh();
  };

  return (
    <button
      onClick={handleLogout}
      className="font-mono text-[11px] tracking-[0.15em] text-j-text-secondary uppercase hover:text-j-error transition-colors"
    >
      {label}
    </button>
  );
}

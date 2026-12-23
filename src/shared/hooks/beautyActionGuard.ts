import { toast } from 'sonner';

/** İzin yoksa uyarı verir ve false döner. */
export function assertBeautyAction(allowed: boolean, tm: (key: string) => string): boolean {
  if (allowed) return true;
  toast.error(tm('hrNoPermission') || 'Bu işlem için yetkiniz yok.');
  return false;
}

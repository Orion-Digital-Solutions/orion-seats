export type ToastState = { msg: string; kind?: 'ok'; id: number } | null;

export function Toast({ toast }: { toast: ToastState }) {
  return (
    <div className={'toast' + (toast?.kind ? ' ' + toast.kind : '')} role="status" hidden={!toast}>
      {toast?.msg}
    </div>
  );
}

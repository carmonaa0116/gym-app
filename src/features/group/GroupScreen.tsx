import { ChevronRight, Lock } from 'lucide-react';
import type { Account } from '../../../shared/account';
import type { Member } from '../../../shared/group';
import { accessStore } from '../../data/access';
import { listMembers } from '../../data/account';
import { Button, Empty } from '../../components/ui';
import { openOverlay } from '../../lib/nav';
import { Avatar, useRemote } from '../account/parts';
import { RemoteProblem } from './parts';

const CARD = 'flex min-h-20 w-full items-center gap-4 rounded-2xl bg-surface p-4 text-left';

export function GroupScreen() {
  const access = accessStore.use();
  return (
    <div className="flex h-full flex-col">
      <header className="pt-safe border-b border-line px-4 pb-2"><h1 className="text-xl font-extrabold">Grupo</h1></header>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 pb-8 pt-3">
        {access.kind === 'account' ? <Members account={access.account} /> : (
          <Empty title="Crea tu cuenta para ver a tu grupo">
            <Button tone="primary" className="mt-4" onClick={() => openOverlay({ kind: 'auth', view: 'claim' })}>Crear cuenta</Button>
          </Empty>
        )}
      </div>
    </div>
  );
}

function Members({ account }: { account: Account }) {
  const { data, error, reload } = useRemote<Member[]>(listMembers);
  const friends = data?.filter((m) => !m.me);
  return (
    <>
      <button onClick={() => openOverlay({ kind: 'profile' })} className={`${CARD} active:bg-raised`}>
        <Avatar name={account.name} color={account.color} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-lg font-extrabold">{account.name}</span>
          <span className="block text-sm text-dim">Tu perfil{account.is_private && ' · privado'}</span>
        </span>
        <ChevronRight size={20} className="text-faint" />
      </button>

      {error && !data && <RemoteProblem error={error} onRetry={() => void reload()} />}
      {friends?.length === 0 && (
        <Empty title="Aún no hay nadie más">
          {account.is_admin
            ? <><p>Invita a tus amigos y aparecerán aquí.</p><Button tone="primary" className="mt-4" onClick={() => openOverlay({ kind: 'account' })}>Invitar</Button></>
            : 'Cuando entren más amigos aparecerán aquí.'}
        </Empty>
      )}
      {!!friends?.length && (
        <>
          <h2 className="px-1 pt-3 text-sm font-bold text-dim">Tus amigos</h2>
          <ul className="space-y-3">
            {friends.map((m, i) => (
              <li key={m.username ?? `privado-${i}`}>
                {m.username ? (
                  <button onClick={() => openOverlay({ kind: 'friend', username: m.username! })} className={`${CARD} active:bg-raised`}>
                    <Avatar name={m.name} color={m.color} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-lg font-extrabold">{m.name}</span>
                      <span className="block truncate text-sm text-dim">@{m.username}</span>
                    </span>
                    <ChevronRight size={20} className="text-faint" />
                  </button>
                ) : (
                  <div className={CARD}>
                    <Avatar name={m.name} color={m.color} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-lg font-extrabold">{m.name}</span>
                      <span className="block text-sm text-dim">Perfil privado</span>
                    </span>
                    <Lock size={18} className="text-faint" />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

import { Check, ChevronDown, LogOut, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { ReelAccountView } from '../../../shared/channels';

/** "All accounts ▾" / "@alice ▾": whose saved reels the tab shows, plus adding and signing out of accounts. */
export function AccountPicker({
  accounts,
  account,
  onPick,
  onAdd,
  onSignOut,
}: {
  accounts: ReelAccountView[];
  /** 'all' or an account id. */
  account: string;
  onPick: (account: string) => void;
  onAdd: () => void;
  onSignOut: (a: ReelAccountView) => void;
}) {
  const picked = accounts.find((a) => a.id === account);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline" aria-label="Instagram account">
          {picked ? `@${picked.username}` : 'All accounts'}
          <ChevronDown className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-56">
        <DropdownMenuItem onSelect={() => onPick('all')}>
          <Check className={account === 'all' ? 'h-4 w-4' : 'h-4 w-4 opacity-0'} />
          All accounts
        </DropdownMenuItem>
        {accounts.map((a) => (
          <DropdownMenuItem key={a.id} onSelect={() => onPick(a.id)}>
            <Check className={a.id === account ? 'h-4 w-4' : 'h-4 w-4 opacity-0'} />@{a.username}
            {!a.signedIn && <span className="ml-auto text-xs text-muted-foreground">signed out</span>}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onAdd}>
          <Plus className="h-4 w-4" />
          Add Instagram account
        </DropdownMenuItem>
        {picked && (
          <DropdownMenuItem onSelect={() => onSignOut(picked)}>
            <LogOut className="h-4 w-4" />
            Sign out of @{picked.username}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { ACCOUNTS_ENABLED } from './config';
import { createAccountApi, type AccountApi } from './accountApi';
import type { AccountInfo, CloudRecordPage } from './types';

export interface AccountContextValue {
  enabled: boolean;
  account: AccountInfo | null;
  loading: boolean;
  register(input: { username: string; password: string; nickname?: string }): Promise<void>;
  login(input: { username: string; password: string }): Promise<void>;
  logout(): Promise<void>;
  updateNickname(nickname: string): Promise<void>;
  changePassword(input: { currentPassword: string; newPassword: string }): Promise<void>;
  deleteAccount(password: string): Promise<void>;
  clearRecords(): Promise<void>;
  listRecords(options?: { limit?: number; cursor?: string | null }): Promise<CloudRecordPage>;
}

const AccountContext = createContext<AccountContextValue | null>(null);

interface AccountProviderProps {
  children: ReactNode;
  api?: AccountApi;
  enabled?: boolean;
}

export function AccountProvider({
  children,
  api,
  enabled = ACCOUNTS_ENABLED,
}: AccountProviderProps) {
  const client = useMemo(() => api ?? createAccountApi(), [api]);
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [loading, setLoading] = useState(enabled);

  useEffect(() => {
    if (!enabled) {
      setAccount(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    void client
      .me()
      .then((next) => {
        if (!cancelled) setAccount(next);
      })
      .catch(() => {
        if (!cancelled) setAccount(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [client, enabled]);

  const register = useCallback(
    async (input: { username: string; password: string; nickname?: string }) => {
      if (!enabled) throw new Error('当前版本未启用账号功能');
      const next = await client.register(input);
      setAccount(next);
    },
    [client, enabled],
  );

  const login = useCallback(
    async (input: { username: string; password: string }) => {
      if (!enabled) throw new Error('当前版本未启用账号功能');
      const next = await client.login(input);
      setAccount(next);
    },
    [client, enabled],
  );

  const logout = useCallback(async () => {
    if (enabled) {
      try {
        await client.logout();
      } catch {
        // 网络异常时仍以本地登出处理，Cookie 由服务端过期或下次登录覆盖
      }
    }
    setAccount(null);
  }, [client, enabled]);

  const updateNickname = useCallback(
    async (nickname: string) => {
      if (!enabled) throw new Error('当前版本未启用账号功能');
      const next = await client.updateNickname(nickname);
      setAccount(next);
    },
    [client, enabled],
  );

  const changePassword = useCallback(
    async (input: { currentPassword: string; newPassword: string }) => {
      if (!enabled) throw new Error('当前版本未启用账号功能');
      await client.changePassword(input);
    },
    [client, enabled],
  );

  const deleteAccount = useCallback(
    async (password: string) => {
      if (!enabled) throw new Error('当前版本未启用账号功能');
      await client.deleteAccount(password);
      setAccount(null);
    },
    [client, enabled],
  );

  const clearRecords = useCallback(async () => {
    if (!enabled) throw new Error('当前版本未启用账号功能');
    await client.clearRecords();
  }, [client, enabled]);

  const listRecords = useCallback(
    async (options?: { limit?: number; cursor?: string | null }) => {
      if (!enabled) throw new Error('当前版本未启用账号功能');
      return client.listRecords(options);
    },
    [client, enabled],
  );

  const value = useMemo<AccountContextValue>(
    () => ({
      enabled,
      account,
      loading,
      register,
      login,
      logout,
      updateNickname,
      changePassword,
      deleteAccount,
      clearRecords,
      listRecords,
    }),
    [
      enabled,
      account,
      loading,
      register,
      login,
      logout,
      updateNickname,
      changePassword,
      deleteAccount,
      clearRecords,
      listRecords,
    ],
  );

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAccount(): AccountContextValue {
  const context = useContext(AccountContext);
  if (context === null) {
    throw new Error('useAccount 必须在 AccountProvider 内使用');
  }
  return context;
}

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { createAccountApi, type AccountApi } from './accountApi';
import type { AccountInfo, CloudRecordPage } from './types';

export interface AccountContextValue {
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
}

export function AccountProvider({ children, api }: AccountProviderProps) {
  const client = useMemo(() => api ?? createAccountApi(), [api]);
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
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
  }, [client]);

  const register = useCallback(
    async (input: { username: string; password: string; nickname?: string }) => {
      const next = await client.register(input);
      setAccount(next);
    },
    [client],
  );

  const login = useCallback(
    async (input: { username: string; password: string }) => {
      const next = await client.login(input);
      setAccount(next);
    },
    [client],
  );

  const logout = useCallback(async () => {
    try {
      await client.logout();
    } catch {
      // 网络异常时仍以本地登出处理，Cookie 由服务端过期或下次登录覆盖
    } finally {
      setAccount(null);
    }
  }, [client]);

  const updateNickname = useCallback(
    async (nickname: string) => {
      const next = await client.updateNickname(nickname);
      setAccount(next);
    },
    [client],
  );

  const changePassword = useCallback(
    async (input: { currentPassword: string; newPassword: string }) => {
      await client.changePassword(input);
    },
    [client],
  );

  const deleteAccount = useCallback(
    async (password: string) => {
      await client.deleteAccount(password);
      setAccount(null);
    },
    [client],
  );

  const clearRecords = useCallback(async () => {
    await client.clearRecords();
  }, [client]);

  const listRecords = useCallback(
    (options?: { limit?: number; cursor?: string | null }) => client.listRecords(options),
    [client],
  );

  const value = useMemo<AccountContextValue>(
    () => ({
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

'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError, login } from '@/lib/api/apiClient';
import { useAuthStore } from '@/store/authStore';

export default function LoginPage() {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [isPending, setPending] = useState(false);
  const setCurrentUser = useAuthStore((state) => state.setCurrentUser);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending) return;
    setPending(true);
    setErrorMessage('');

    try {
      const result = await login({ username, password });
      if (result.user) {
        setCurrentUser(result.user);
      }
      // 跳转完成前保持禁用，避免慢网络下重复创建会话。
      window.location.assign('/');
    } catch (err) {
      setPending(false);
      setErrorMessage(err instanceof ApiError ? err.message : '登录失败，请稍后重试');
    }
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center px-6 py-8">
      <h1 className="mb-6 flex items-center gap-2 text-2xl font-semibold">
        <img src="/feedfuse-logo.svg" alt="" width={32} height={32} />
        FeedFuse
      </h1>
      <form className="w-full max-w-sm space-y-4" onSubmit={handleSubmit}>
        <div className="space-y-2">
          <Label htmlFor="login-username">用户名</Label>
          <Input
            id="login-username"
            type="text"
            autoComplete="username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            aria-invalid={errorMessage ? 'true' : 'false'}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="login-password">密码</Label>
          <Input
            id="login-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-invalid={errorMessage ? 'true' : 'false'}
          />
        </div>

        {errorMessage ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage}
          </p>
        ) : null}

        <Button type="submit" className="h-10 w-full" disabled={isPending}>
          {isPending ? '登录中…' : '登录'}
        </Button>
      </form>
    </div>
  );
}

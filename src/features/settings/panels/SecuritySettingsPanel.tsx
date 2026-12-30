'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import { SquarePen, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  ApiError,
  createUser,
  deleteUser,
  listUsers,
  logout,
  updateCurrentUserProfile,
  updateUser,
  type CurrentUser,
  type CurrentUserRole,
  type CurrentUserStatus,
} from '@/lib/api/apiClient';
import { useAuthStore } from '@/store/authStore';

type SecurityDialogMode = 'current-user' | 'create-user' | 'edit-user';

interface UserFormState {
  username: string;
  role: CurrentUserRole;
  status: CurrentUserStatus;
  password: string;
}

const EMPTY_USER_FORM: UserFormState = {
  username: '',
  role: 'member',
  status: 'active',
  password: '',
};

function getRoleLabel(role?: CurrentUserRole): string {
  return role === 'admin' ? '管理员' : '成员';
}

function getUserTypeLabel(user: CurrentUser | null | undefined): string | null {
  return user?.type === 'initial_admin' ? '初始用户' : null;
}

function getStatusLabel(status?: CurrentUserStatus): string {
  return status === 'disabled' ? '已禁用' : '启用中';
}

function buildEditUserForm(user: CurrentUser): UserFormState {
  return {
    username: user.username ?? '',
    role: user.role,
    status: user.status ?? 'active',
    password: '',
  };
}

function isInitialAdminUser(user: CurrentUser | null | undefined): boolean {
  return user?.type === 'initial_admin';
}

export default function SecuritySettingsPanel() {
  const nextPasswordLabelId = 'settings-next-password-label';
  const confirmPasswordLabelId = 'settings-confirm-password-label';
  const currentUser = useAuthStore((state) => state.currentUser);
  const setCurrentUser = useAuthStore((state) => state.setCurrentUser);
  const clearCurrentUser = useAuthStore((state) => state.clearCurrentUser);

  const [users, setUsers] = useState<CurrentUser[]>([]);
  const [usersMessage, setUsersMessage] = useState('');
  const [isUsersError, setIsUsersError] = useState(false);
  const [securityMessage, setSecurityMessage] = useState('');
  const [isSecurityError, setIsSecurityError] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [nextPassword, setNextPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [currentUsername, setCurrentUsername] = useState('');
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [deletingUser, setDeletingUser] = useState<CurrentUser | null>(null);
  const [dialogMode, setDialogMode] = useState<SecurityDialogMode | null>(null);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [userForm, setUserForm] = useState<UserFormState>(EMPTY_USER_FORM);
  const [isCurrentUserPending, startCurrentUserTransition] = useTransition();
  const [isLogoutPending, startLogoutTransition] = useTransition();
  const [isUsersPending, startUsersTransition] = useTransition();
  const [isDeletePending, startDeleteTransition] = useTransition();

  const isAdmin = currentUser?.role === 'admin';
  const canDeleteManagedUsers = isInitialAdminUser(currentUser);
  const isUserEditorOpen = dialogMode === 'create-user' || dialogMode === 'edit-user';
  const managedUsers = useMemo(
    () => users.filter((user) => !isInitialAdminUser(user)),
    [users],
  );
  const editingUser = useMemo(
    () => users.find((user) => user.id === editingUserId) ?? null,
    [editingUserId, users],
  );

  const resetUsersFeedback = () => {
    setUsersMessage('');
    setIsUsersError(false);
  };

  const resetSecurityFeedback = () => {
    setSecurityMessage('');
    setIsSecurityError(false);
  };

  const loadUsers = () => {
    if (!isAdmin) {
      setUsers([]);
      return;
    }

    startUsersTransition(() => {
      return listUsers({ notifyOnError: false })
        .then((items) => {
          setUsers(items);
          setIsUsersError(false);
        })
        .catch((err) => {
          setIsUsersError(true);
          setUsersMessage(err instanceof ApiError ? err.message : '加载用户失败');
        });
    });
  };

  useEffect(() => {
    loadUsers();
    // 只在当前用户身份变化时刷新用户列表。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, currentUser?.role]);

  const resetSecurityForm = () => {
    // 保存成功或关闭编辑区后清空全部密码，避免敏感输入留在下一次编辑中。
    setCurrentPassword('');
    setNextPassword('');
    setConfirmPassword('');
  };

  const closeEditorDialog = () => {
    setDialogMode(null);
    setEditingUserId(null);
    setUserForm(EMPTY_USER_FORM);
    resetUsersFeedback();
    resetSecurityFeedback();
    resetSecurityForm();
  };

  const closeDeleteDialog = () => {
    if (isDeletePending) {
      return;
    }
    setDeletingUser(null);
    resetUsersFeedback();
  };

  const openCurrentUserDialog = () => {
    setDialogMode('current-user');
    setCurrentUsername(currentUser?.username ?? '');
    resetSecurityFeedback();
    resetSecurityForm();
  };

  const openCreateUserDialog = () => {
    setDialogMode('create-user');
    setEditingUserId(null);
    setUserForm(EMPTY_USER_FORM);
    resetUsersFeedback();
  };

  const openEditUserDialog = (user: CurrentUser) => {
    setDialogMode('edit-user');
    setEditingUserId(user.id);
    // 编辑副本与用户列表分开，取消时不修改列表。
    setUserForm(buildEditUserForm(user));
    resetUsersFeedback();
  };

  const openDeleteDialog = (user: CurrentUser) => {
    setDeletingUser(user);
    resetUsersFeedback();
  };

  const submitCurrentUserProfile = () => {
    const normalizedUsername = currentUsername.trim();
    const normalizedNextPassword = nextPassword.trim();
    const normalizedConfirmPassword = confirmPassword.trim();
    const shouldChangePassword =
      normalizedNextPassword.length > 0 || normalizedConfirmPassword.length > 0;

    if (!normalizedUsername) {
      setIsSecurityError(true);
      setSecurityMessage('请输入用户名');
      return;
    }

    if (shouldChangePassword) {
      if (normalizedNextPassword.length < 8) {
        setIsSecurityError(true);
        setSecurityMessage('新密码至少需要 8 位');
        return;
      }

      if (normalizedNextPassword !== normalizedConfirmPassword) {
        setIsSecurityError(true);
        setSecurityMessage('两次输入的新密码不一致');
        return;
      }

      if (!currentPassword) {
        setIsSecurityError(true);
        setSecurityMessage('请输入当前密码');
        return;
      }
    }

    setSecurityMessage('');
    setIsSecurityError(false);

    startCurrentUserTransition(() => {
      return updateCurrentUserProfile(
        {
          username: normalizedUsername,
          // 仅改密时提交当前密码，并保留用户输入的前后空格供后端验证。
          currentPassword: shouldChangePassword ? currentPassword : undefined,
          nextPassword: shouldChangePassword ? nextPassword : undefined,
        },
        { notifyOnError: false, redirectOnUnauthorized: false },
      )
        .then((updated) => {
          // 当前账号保存成功后，同时刷新当前用户和管理员列表中的镜像数据。
          setCurrentUser(updated);
          setUsers((items) => items.map((item) => (item.id === updated.id ? updated : item)));
          setCurrentUsername(updated.username ?? normalizedUsername);
          resetSecurityForm();
          setIsSecurityError(false);
          setSecurityMessage('账号信息已更新');
        })
        .catch((err) => {
          setIsSecurityError(true);
          setSecurityMessage(err instanceof ApiError ? err.message : '更新账号信息失败，请稍后重试');
        });
    });
  };

  const handleLogout = () => {
    setSecurityMessage('');

    startLogoutTransition(async () => {
      try {
        await logout({ notifyOnError: false, redirectOnUnauthorized: false });
      } finally {
        clearCurrentUser();
        window.location.assign('/login');
      }
    });
  };

  const submitCreateUser = () => {
    setUsersMessage('');
    setIsUsersError(false);

    if (!userForm.username.trim() || userForm.password.trim().length < 8) {
      setIsUsersError(true);
      setUsersMessage('请输入用户名和至少 8 位密码');
      return;
    }

    startUsersTransition(() => {
      return createUser(
        {
          username: userForm.username.trim(),
          password: userForm.password,
          role: userForm.role,
        },
        { notifyOnError: false },
      )
        .then((created) => {
          setUsers((items) => [...items, created]);
          closeEditorDialog();
        })
        .catch((err) => {
          setIsUsersError(true);
          setUsersMessage(err instanceof ApiError ? err.message : '创建用户失败');
        });
    });
  };

  const submitEditUser = () => {
    if (!editingUser) {
      return;
    }

    const normalizedUsername = userForm.username.trim();
    if (!normalizedUsername) {
      setIsUsersError(true);
      setUsersMessage('请输入用户名');
      return;
    }

    setUsersMessage('');
    setIsUsersError(false);

    const patch: {
      username?: string;
      role?: CurrentUserRole;
      status?: CurrentUserStatus;
      password?: string;
    } = {
      username: normalizedUsername,
      role: userForm.role,
      status: userForm.status,
    };

    startUsersTransition(() => {
      return updateUser(editingUser.id, patch, { notifyOnError: false })
        .then((updated) => {
          setUsers((items) => items.map((item) => (item.id === updated.id ? updated : item)));
          if (updated.id === currentUser?.id && currentUser) {
            setCurrentUser({ ...currentUser, ...updated });
          }
          closeEditorDialog();
        })
        .catch((err) => {
          setIsUsersError(true);
          setUsersMessage(err instanceof ApiError ? err.message : '更新用户失败');
        });
    });
  };

  const submitDeleteUser = () => {
    if (!deletingUser) {
      return;
    }

    setUsersMessage('');
    setIsUsersError(false);

    startDeleteTransition(() => {
      return deleteUser(deletingUser.id, { notifyOnError: false })
        .then(() => {
          setUsers((items) => items.filter((item) => item.id !== deletingUser.id));
          setDeletingUser(null);
        })
        .catch((err) => {
          setIsUsersError(true);
          setUsersMessage(err instanceof ApiError ? err.message : '删除用户失败');
        });
    });
  };

  return (
    <>
      <section hidden={dialogMode !== null} className="space-y-5">
        <div>
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-2">
              <p className="text-sm font-medium text-foreground">当前账号</p>
              <div className="space-y-1 text-sm text-muted-foreground">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-base font-medium text-foreground">{currentUser?.username ?? 'admin'}</p>
                  {getUserTypeLabel(currentUser) ? (
                    <span>{getUserTypeLabel(currentUser)}</span>
                  ) : null}
                  <span>{getRoleLabel(currentUser?.role)}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2" hidden={logoutConfirmOpen}>
              <Button
                type="button"
                variant="secondary"
                data-testid="security-current-user-edit-button"
                onClick={openCurrentUserDialog}
              >
                <SquarePen className="h-4 w-4" />
                编辑
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => setLogoutConfirmOpen(true)}
                disabled={isLogoutPending}
              >
                {isLogoutPending ? '退出中…' : '退出登录'}
              </Button>
            </div>
          </div>
          {logoutConfirmOpen && (
            <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-sm">
              <p className="mr-auto">确认退出登录？</p>
              <Button autoFocus variant="outline" disabled={isLogoutPending} onClick={() => setLogoutConfirmOpen(false)}>
                取消
              </Button>
              <Button disabled={isLogoutPending} onClick={handleLogout}>
                {isLogoutPending ? '退出中…' : '确认退出'}
              </Button>
            </div>
          )}
        </div>

        {isAdmin ? (
          <div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm font-medium text-foreground">用户管理</p>
              <Button
                type="button"
                size="compact"
                data-testid="security-create-user-button"
                onClick={openCreateUserDialog}
              >
                <UserPlus className="h-4 w-4" />
                新增用户
              </Button>
            </div>

            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full divide-y divide-border text-sm">
                <thead className="bg-muted/40">
                  <tr>
                    <th className="px-2 py-3 sm:px-4 text-left font-medium text-muted-foreground">用户名</th>
                    <th className="px-2 py-3 sm:px-4 text-left font-medium text-muted-foreground">角色</th>
                    <th className="px-2 py-3 sm:px-4 text-left font-medium text-muted-foreground">状态</th>
                    <th className="px-2 py-3 sm:px-4 text-right font-medium text-muted-foreground">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {managedUsers.length > 0 ? (
                    managedUsers.map((user) => (
                      <tr key={user.id} className="bg-background">
                        <td className="break-all px-2 py-3 font-medium text-foreground sm:px-4">{user.username ?? `#${user.id}`}</td>
                        <td className="px-2 py-3 sm:px-4">
                          <span>
                            {getRoleLabel(user.role)}
                          </span>
                        </td>
                        <td className="px-2 py-3 sm:px-4">
                          <span className={user.status === 'disabled' ? 'text-destructive' : undefined}>
                            {getStatusLabel(user.status)}
                          </span>
                        </td>
                        <td className="px-2 py-3 sm:px-4 text-right">
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <Button
                              type="button"
                              size="compact"
                              variant="secondary"
                              data-testid={`security-user-edit-${user.id}`}
                              onClick={() => openEditUserDialog(user)}
                            >
                              编辑
                            </Button>
                            {canDeleteManagedUsers ? (
                              <Button
                                type="button"
                                size="compact"
                                variant="outline"
                                className="text-destructive"
                                data-testid={`security-user-delete-${user.id}`}
                                onClick={() => openDeleteDialog(user)}
                              >
                                删除
                              </Button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr className="bg-background">
                      <td
                        colSpan={4}
                        className="px-4 py-10 text-center text-sm text-muted-foreground"
                      >
                        {isUsersPending ? '正在加载用户…' : isUsersError ? null : '暂无用户'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {deletingUser && (
              <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                <p className="mr-auto break-all">删除「{deletingUser.username}」及其关联数据？此操作无法恢复。</p>
                <Button autoFocus variant="outline" disabled={isDeletePending} onClick={closeDeleteDialog}>
                  取消
                </Button>
                <Button variant="destructive" disabled={isDeletePending} onClick={submitDeleteUser}>
                  {isDeletePending ? '删除中…' : '删除'}
                </Button>
              </div>
            )}
            {usersMessage ? (
              <p className={isUsersError ? 'mt-3 text-sm text-destructive' : 'mt-3 text-sm text-muted-foreground'}>
                {usersMessage}
              </p>
            ) : null}
          </div>
        ) : null}
      </section>

      {dialogMode === 'current-user' && (
        <section aria-labelledby="settings-editor-title" className="space-y-4">
          <h3 id="settings-editor-title" className="text-base font-semibold">编辑当前账号</h3>

          <div className="grid gap-4">
            <div className="space-y-2">
              <Label htmlFor="settings-current-username">用户名</Label>
              <Input
                autoFocus
                id="settings-current-username"
                value={currentUsername}
                onChange={(event) => setCurrentUsername(event.target.value)}
                autoComplete="username"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="settings-current-password">当前密码</Label>
              <Input
                id="settings-current-password"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                placeholder="修改密码时必填"
              />
            </div>

            <div className="space-y-2">
              <Label id={nextPasswordLabelId} htmlFor="settings-next-password">
                新密码
              </Label>
              <Input
                id="settings-next-password"
                type="password"
                autoComplete="new-password"
                aria-labelledby={nextPasswordLabelId}
                value={nextPassword}
                onChange={(event) => setNextPassword(event.target.value)}
                placeholder="至少 8 位"
              />
            </div>
            <div className="space-y-2">
              <Label id={confirmPasswordLabelId} htmlFor="settings-confirm-password">
                确认新密码
              </Label>
              <Input
                id="settings-confirm-password"
                type="password"
                autoComplete="new-password"
                aria-labelledby={confirmPasswordLabelId}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
              />
            </div>
          </div>

          <DialogFooter className="gap-3 sm:items-center">
            {securityMessage ? (
              <p className={isSecurityError ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>
                {securityMessage}
              </p>
            ) : null}
            <Button type="button" variant="outline" onClick={closeEditorDialog}>
              关闭
            </Button>
            <Button type="button" onClick={submitCurrentUserProfile} disabled={isCurrentUserPending}>
              {isCurrentUserPending ? '保存中…' : '保存'}
            </Button>
          </DialogFooter>
        </section>
      )}

      {isUserEditorOpen && (
        <section aria-labelledby="settings-editor-title" className="space-y-4">
          <h3 id="settings-editor-title" className="text-base font-semibold">{dialogMode === 'create-user' ? '新增用户' : '编辑用户'}</h3>

          <div className="grid gap-4">
            <div className="space-y-2">
              <Label htmlFor="security-user-form-username">用户名</Label>
              <Input
                autoFocus
                id="security-user-form-username"
                value={userForm.username}
                onChange={(event) =>
                  setUserForm((current) => ({ ...current, username: event.target.value }))
                }
                autoComplete="off"
              />
            </div>

            {dialogMode === 'create-user' ? (
              <div className="space-y-2">
                <Label htmlFor="security-user-form-password">新密码</Label>
                <Input
                  id="security-user-form-password"
                  type="password"
                  value={userForm.password}
                  onChange={(event) =>
                    setUserForm((current) => ({ ...current, password: event.target.value }))
                  }
                  placeholder="至少 8 位"
                  autoComplete="new-password"
                />
              </div>
            ) : null}

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="security-user-form-role">角色</Label>
                <Select
                  value={userForm.role}
                  onValueChange={(value) =>
                    setUserForm((current) => ({
                      ...current,
                      role: value as CurrentUserRole,
                    }))
                  }
                >
                  <SelectTrigger id="security-user-form-role" aria-label="角色">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="member">成员</SelectItem>
                    <SelectItem value="admin">管理员</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="security-user-form-status">状态</Label>
                <Select
                  value={userForm.status}
                  onValueChange={(value) =>
                    setUserForm((current) => ({
                      ...current,
                      status: value as CurrentUserStatus,
                    }))
                  }
                >
                  <SelectTrigger id="security-user-form-status" aria-label="状态">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">启用中</SelectItem>
                    <SelectItem value="disabled">已禁用</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {isUsersError && usersMessage ? (
              <p className="text-sm text-destructive">{usersMessage}</p>
            ) : null}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={closeEditorDialog}>
              取消
            </Button>
            <Button
              type="button"
              onClick={dialogMode === 'create-user' ? submitCreateUser : submitEditUser}
              disabled={isUsersPending}
            >
              {isUsersPending ? '保存中…' : '保存'}
            </Button>
          </DialogFooter>
        </section>
      )}
    </>
  );
}

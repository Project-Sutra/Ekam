import React, { useEffect, useState } from 'react';

export interface AuthUserProfile {
  name?: string;
  email?: string;
  picture?: string;
  provider?: 'google' | 'microsoft' | 'apple' | 'local';
  accessToken?: string;
}

interface ProfileAvatarProps {
  user?: AuthUserProfile | null;
  onClick?: () => void;
}

function getInitials(name?: string, email?: string): string {
  const source = (name || email || 'S').trim();
  const parts = source.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export const ProfileAvatar: React.FC<ProfileAvatarProps> = ({ user, onClick }) => {
  const [avatarUrl, setAvatarUrl] = useState<string | null>(user?.picture || null);

  useEffect(() => {
    let revokedUrl: string | null = null;
    let cancelled = false;

    async function resolveAvatar() {
      if (user?.picture) {
        setAvatarUrl(user.picture);
        return;
      }

      if (user?.provider === 'microsoft' && user.accessToken) {
        try {
          const res = await fetch('https://graph.microsoft.com/v1.0/me/photo/$value', {
            headers: { Authorization: `Bearer ${user.accessToken}` },
          });
          if (res.ok) {
            const blob = await res.blob();
            const objectUrl = URL.createObjectURL(blob);
            revokedUrl = objectUrl;
            if (!cancelled) setAvatarUrl(objectUrl);
            return;
          }
        } catch {
          // Fall back to monogram cleanly
        }
      }

      if (!cancelled) setAvatarUrl(null);
    }

    resolveAvatar();
    return () => {
      cancelled = true;
      if (revokedUrl) URL.revokeObjectURL(revokedUrl);
    };
  }, [user?.picture, user?.provider, user?.accessToken]);

  const label = user?.name || user?.email || 'Profile';

  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      style={{
        width: 32,
        height: 32,
        borderRadius: '50%',
        border: '1.5px solid var(--rudraksha-brown)',
        background: avatarUrl ? 'var(--shweta-white)' : 'var(--kesari-saffron)',
        color: 'var(--shweta-white)',
        fontFamily: 'var(--font-mono)',
        fontSize: 11,
        fontWeight: 700,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        padding: 0,
        cursor: 'pointer',
        flexShrink: 0,
      }}
    >
      {avatarUrl ? (
        <img
          src={avatarUrl}
          alt={label}
          referrerPolicy="no-referrer"
          onError={() => setAvatarUrl(null)}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      ) : (
        <span>{getInitials(user?.name, user?.email)}</span>
      )}
    </button>
  );
};

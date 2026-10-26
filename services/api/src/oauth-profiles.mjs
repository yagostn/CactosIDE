const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function verifiedGithubEmail(value) {
  if (!Array.isArray(value)) return null;
  const valid = value.filter(
    (item) =>
      item?.verified === true &&
      typeof item.email === 'string' &&
      emailPattern.test(item.email.trim()),
  );
  const selected = valid.find((item) => item.primary === true) ?? valid[0];
  return selected?.email.trim().toLowerCase() ?? null;
}

export function githubOAuthProfile(profile, emails) {
  const email = verifiedGithubEmail(emails);
  if (!profile?.id || !email) return null;
  return {
    subject: String(profile.id),
    email,
    name: String(profile.name ?? profile.login ?? email)
      .trim()
      .slice(0, 120),
  };
}

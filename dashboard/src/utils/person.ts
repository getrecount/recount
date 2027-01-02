// Their name, or their address if they haven't given one.
export function personName(person: {
  firstName: string | null;
  lastName: string | null;
  email: string;
}): string {
  return (
    [person.firstName, person.lastName].filter(Boolean).join(' ') ||
    person.email
  );
}

import { Modal, ModalBody, ModalFooter, ModalHeader } from 'flowbite-react';
import { HiKey } from 'react-icons/hi';
import { ROLE_LABEL } from '@meltek/schema';
import { Avatar } from '../shared/Avatar';
import { Button } from '../shared/primitives';
import { useCurrentUser } from './session';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

/** Your own account: who you are signed in as, your role, and a way to change your password. */
export function ProfileDialog({ open, onClose, onChangePassword }: { open: boolean; onClose: () => void; onChangePassword: () => void }) {
  const user = useCurrentUser();
  return (
    <Modal show={open} onClose={onClose} size="md" dismissible>
      <ModalHeader className="border-[var(--line)] [&>h3]:text-[15px] [&>h3]:font-semibold">My profile</ModalHeader>
      <ModalBody className="bg-[var(--surface-1)]">
        {user && (
          <div className="profile-card">
            <span className="acct-avatar"><Avatar size={64} /><i aria-hidden="true" /></span>
            <strong>{user.name}</strong>
            <span>{user.email}</span>
            <span className="acct-role">{ROLE_LABEL[user.role]}</span>
            <dl>
              <div><dt>Status</dt><dd>{user.isActive ? 'Active' : 'Inactive'}</dd></div>
              <div><dt>Member since</dt><dd>{day(user.createdAt)}</dd></div>
            </dl>
          </div>
        )}
      </ModalBody>
      <ModalFooter className="justify-end border-[var(--line)] bg-[var(--surface-1)]">
        <Button variant="ghost" onClick={onClose}>Close</Button>
        <Button variant="primary" onClick={() => { onClose(); onChangePassword(); }}><HiKey aria-hidden="true" className="mr-1.5" />Change password</Button>
      </ModalFooter>
    </Modal>
  );
}

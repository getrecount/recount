import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import buildSuccessResponse from '@/utils/buildSuccessResponse';
import { entityName } from '@/utils/zod';
import {
  createTeam,
  countMembersForTeam,
  deleteTeam,
  getMemberForTeam,
  getTeamsForUser,
  getTeamMembers,
  removeMember,
  transferOwnership,
  updateMemberRole,
  updateTeam
} from '@/services/teams';
import { getEntitlements } from '@/services/entitlements';
import {
  afterOwnershipTransfer,
  beforeOwnershipTransfer,
  beforeTeamCreated,
  limitReachedMessage
} from '@/plugins';
import {
  getPendingInvitation,
  inviteToTeam,
  revokeInvitation
} from '@/services/invitations';
import { isUniqueViolation } from '@/services/database';

export async function createController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { name } = z.object({ name: entityName }).parse(req.body);
    const userId = req.recountUser!.id;
    await beforeTeamCreated(userId);
    const team = await createTeam(name, userId);
    res.status(201).json(buildSuccessResponse(team));
  } catch (err) {
    if (isUniqueViolation(err)) {
      next(new ApiError('Conflict', 'A team with that name already exists'));
    } else {
      next(err);
    }
  }
}

export async function listController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const teams = await getTeamsForUser(req.recountUser!.id);
    res.json(buildSuccessResponse(teams));
  } catch (err) {
    next(err);
  }
}

export async function getController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const team = req.recountTeam!;
    res.json(buildSuccessResponse(team));
  } catch (err) {
    next(err);
  }
}

export async function updateController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (req.recountTeamRole !== 'owner' && req.recountTeamRole !== 'admin') {
      throw new ApiError(
        'Forbidden',
        'Only team owners and admins can update team settings'
      );
    }
    const { name } = z.object({ name: entityName }).parse(req.body);
    const team = await updateTeam(req.recountTeam!.id, name);
    res.json(buildSuccessResponse(team));
  } catch (err) {
    next(err);
  }
}

export async function deleteController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (req.recountTeamRole !== 'owner') {
      throw new ApiError(
        'Forbidden',
        'Only the team owner can delete the team'
      );
    }
    await deleteTeam(req.recountTeam!);
    res.sendStatus(204);
  } catch (err) {
    next(err);
  }
}

export async function listMembersController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const team = req.recountTeam!;
    const members = await getTeamMembers(team.id, team.owner);
    res.json(buildSuccessResponse(members));
  } catch (err) {
    next(err);
  }
}

export async function updateMemberController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { userId } = z
      .object({ userId: z.string().uuid() })
      .parse(req.params);

    const { role } = z
      .object({
        role: z.enum(['owner', 'admin', 'developer', 'member'])
      })
      .parse(req.body);

    const team = req.recountTeam!;
    const requesterId = req.recountUser!.id;
    const requesterRole = req.recountTeamRole;

    if (role === 'owner') {
      if (requesterRole !== 'owner') {
        throw new ApiError(
          'Forbidden',
          'Only the team owner can transfer ownership'
        );
      }
      if (userId === requesterId) {
        throw new ApiError('BadRequest', 'You are already the owner');
      }
      const member = await getMemberForTeam(team.id, userId);
      if (!member) {
        throw new ApiError('NotFound', 'Member not found');
      }
      await beforeOwnershipTransfer(team, userId);
      await transferOwnership(team.id, userId, requesterId);
      // Best-effort: the transfer has happened.
      await afterOwnershipTransfer({ ...team, owner: userId }, userId);
    } else {
      if (requesterRole !== 'owner' && requesterRole !== 'admin') {
        throw new ApiError(
          'Forbidden',
          'Only team owners and admins can update member roles'
        );
      }
      if (userId === team.owner) {
        throw new ApiError(
          'BadRequest',
          'Cannot change the role of the team owner'
        );
      }
      const member = await getMemberForTeam(team.id, userId);
      if (!member) {
        throw new ApiError('NotFound', 'Member not found');
      }
      await updateMemberRole(team.id, userId, role);
    }

    res.sendStatus(204);
  } catch (err) {
    next(err);
  }
}

export async function removeMemberController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const role = req.recountTeamRole;
    if (role !== 'owner' && role !== 'admin') {
      throw new ApiError(
        'Forbidden',
        'Only team owners and admins can remove members'
      );
    }

    const { userId } = z
      .object({ userId: z.string().uuid() })
      .parse(req.params);

    if (userId === req.recountTeam!.owner) {
      throw new ApiError('BadRequest', 'Cannot remove the team owner');
    }

    await removeMember(req.recountTeam!.id, userId);
    res.sendStatus(204);
  } catch (err) {
    next(err);
  }
}

export async function revokeInvitationController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const role = req.recountTeamRole;
    if (role !== 'owner' && role !== 'admin') {
      throw new ApiError(
        'Forbidden',
        'Only team owners and admins can revoke invitations'
      );
    }

    const { invitationId } = z
      .object({ invitationId: z.string().uuid() })
      .parse(req.params);

    await revokeInvitation(invitationId, req.recountTeam!.id);
    res.sendStatus(204);
  } catch (err) {
    next(err);
  }
}

export async function inviteMemberController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const role = req.recountTeamRole;
    if (role !== 'owner' && role !== 'admin') {
      throw new ApiError(
        'Forbidden',
        'Only team owners and admins can invite members'
      );
    }

    const { email, role: memberRole } = z
      .object({
        email: z.email(),
        role: z.enum(['admin', 'developer', 'member']).default('member')
      })
      .parse(req.body);

    const team = req.recountTeam!;
    const inviter = req.recountUser!;

    const { maxMembers } = await getEntitlements(team.id);
    if (maxMembers !== null) {
      const current = await countMembersForTeam(team.id);
      if (current >= maxMembers) {
        throw new ApiError(
          'Forbidden',
          limitReachedMessage('members', maxMembers)
        );
      }
    }

    if (email.toLowerCase() === inviter.email.toLowerCase()) {
      throw new ApiError('BadRequest', 'You cannot invite yourself');
    }

    const existing = await getPendingInvitation(team.id, email);
    if (existing) {
      throw new ApiError(
        'Conflict',
        'This email already has a pending invitation'
      );
    }

    const invitation = await inviteToTeam({
      teamId: team.id,
      teamName: team.name,
      email,
      role: memberRole,
      invitedById: inviter.id,
      inviterName: `${inviter.firstName} ${inviter.lastName}`
    });

    res.status(201).json(buildSuccessResponse(invitation));
  } catch (err) {
    next(err);
  }
}

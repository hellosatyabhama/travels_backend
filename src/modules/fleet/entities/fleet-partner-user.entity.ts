// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { FleetPartnerUserMembershipRole } from '../enums/fleet.enum';
import { FleetPartner } from './fleet-partner.entity';
import { User } from '../../users/entities/user.entity';

/** Membership of platform users in a fleet partner organisation. */
@Entity('fleet_partner_users')
export class FleetPartnerUser {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'partner_id', type: 'uuid' })
  partnerId: string;

  @ManyToOne(() => FleetPartner, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'partner_id', foreignKeyConstraintName: 'fk_fleet_partner_users_partner_id' })
  partner: Relation<FleetPartner>;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'fk_fleet_partner_users_user_id' })
  user: Relation<User>;

  @Column({ name: 'membership_role', type: 'text' })
  membershipRole: FleetPartnerUserMembershipRole;

  @Column({ name: 'is_active', type: 'boolean' })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

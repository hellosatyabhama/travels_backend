import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { returnedRows } from '../../auth/crypto/db-rows';
import { CUSTOMER_LIMITS } from '../customer.constants';
import { CustomerAuditService } from '../customer-audit.service';
import { CustomerContextService } from '../customer-context.service';
import type { CreateEmergencyContactDto, EmergencyContactDto, UpdateEmergencyContactDto } from '../dto/customer.dto';

interface Row { id: string; full_name: string; relationship: string | null; phone: string; is_primary: boolean; created_at: Date; updated_at: Date }
const toDto = (r: Row): EmergencyContactDto => ({
  id: r.id, fullName: r.full_name, relationship: r.relationship, phone: r.phone, isPrimary: r.is_primary, verified: false,
  createdAt: new Date(r.created_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString(),
});
const COLS = 'id, full_name, relationship, phone, is_primary, created_at, updated_at';

/**
 * Emergency contacts (CUS-01). The table is shared with drivers and keyed by user; this service only ever touches the
 * calling customer's rows. Contacts are third-party personal data: private to the owner, never verified and never
 * notified automatically. The SOS workflow is out of scope for this phase.
 */
@Injectable()
export class EmergencyContactService {
  constructor(private readonly ds: DataSource, private readonly ctxSvc: CustomerContextService, private readonly audit: CustomerAuditService) {}

  async list(p: AuthPrincipal): Promise<EmergencyContactDto[]> {
    await this.ctxSvc.customerId(p);
    const rows: Row[] = await this.ds.query(`SELECT ${COLS} FROM emergency_contacts WHERE user_id = $1 AND deleted_at IS NULL ORDER BY is_primary DESC, created_at, id`, [p.userId]);
    return rows.map(toDto);
  }

  private async owned(m: EntityManager | DataSource, userId: string, id: string): Promise<Row> {
    const rows: Row[] = await m.query(`SELECT ${COLS} FROM emergency_contacts WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`, [id, userId]);
    if (!rows.length) throw new NotFoundException('Emergency contact not found');
    return rows[0];
  }

  async create(p: AuthPrincipal, dto: CreateEmergencyContactDto, ctx: ClientContext): Promise<EmergencyContactDto> {
    const id = await this.ds.transaction(async (m) => {
      const customerId = await this.ctxSvc.customerId(p, m, { lock: true });
      const live: Row[] = await m.query(`SELECT ${COLS} FROM emergency_contacts WHERE user_id = $1 AND deleted_at IS NULL`, [p.userId]);
      if (live.length >= CUSTOMER_LIMITS.maxEmergencyContacts) throw new UnprocessableEntityException({ message: `At most ${CUSTOMER_LIMITS.maxEmergencyContacts} emergency contacts are allowed`, code: 'EMERGENCY_CONTACT_LIMIT_REACHED' });
      if (live.some((c) => c.phone === dto.phone)) throw new ConflictException({ message: 'This number is already an emergency contact', code: 'EMERGENCY_CONTACT_DUPLICATE' });
      const primary = live.length === 0 || dto.isPrimary === true;
      if (primary) await m.query(`UPDATE emergency_contacts SET is_primary = false WHERE user_id = $1 AND is_primary AND deleted_at IS NULL`, [p.userId]);
      const row = (await m.query(`INSERT INTO emergency_contacts (user_id, full_name, relationship, phone, is_primary) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [p.userId, dto.fullName, dto.relationship ?? null, dto.phone, primary]))[0];
      await this.audit.record(m, { action: 'customer.emergency_contact.created', actorUserId: p.userId, actorRoles: ['CUSTOMER'], customerId, entityType: 'emergency_contact', entityId: row.id, after: { isPrimary: primary }, ctx });
      return row.id as string;
    });
    return toDto(await this.owned(this.ds, p.userId, id));
  }

  async update(p: AuthPrincipal, contactId: string, dto: UpdateEmergencyContactDto, ctx: ClientContext): Promise<EmergencyContactDto> {
    if (!Object.values(dto).some((v) => v !== undefined)) throw new BadRequestException('No changes supplied');
    if (dto.isPrimary === false) throw new UnprocessableEntityException({ message: 'Promote another contact to change the primary contact', code: 'PRIMARY_CONTACT_REQUIRED' });
    await this.ds.transaction(async (m) => {
      const customerId = await this.ctxSvc.customerId(p, m, { lock: true });
      const cur = await this.owned(m, p.userId, contactId);
      if (dto.phone !== undefined && dto.phone !== cur.phone) {
        const dup = await m.query(`SELECT 1 FROM emergency_contacts WHERE user_id = $1 AND phone = $2 AND id <> $3 AND deleted_at IS NULL`, [p.userId, dto.phone, contactId]);
        if (dup.length) throw new ConflictException({ message: 'This number is already an emergency contact', code: 'EMERGENCY_CONTACT_DUPLICATE' });
      }
      const set: string[] = []; const vals: unknown[] = [contactId, p.userId]; const changed: string[] = [];
      const add = (col: string, v: unknown, k: string) => { vals.push(v); set.push(`${col} = $${vals.length}`); changed.push(k); };
      if (dto.fullName !== undefined) add('full_name', dto.fullName, 'fullName');
      if (dto.relationship !== undefined) add('relationship', dto.relationship, 'relationship');
      if (dto.phone !== undefined) add('phone', dto.phone, 'phone');
      if (dto.isPrimary === true && !cur.is_primary) {
        await m.query(`UPDATE emergency_contacts SET is_primary = false WHERE user_id = $1 AND is_primary AND deleted_at IS NULL`, [p.userId]);
        add('is_primary', true, 'isPrimary');
      }
      if (!set.length) return;
      await m.query(`UPDATE emergency_contacts SET ${set.join(', ')} WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`, vals);
      await this.audit.record(m, { action: 'customer.emergency_contact.updated', actorUserId: p.userId, actorRoles: ['CUSTOMER'], customerId, entityType: 'emergency_contact', entityId: contactId, after: { changedFields: changed.join(',') }, ctx });
    });
    return toDto(await this.owned(this.ds, p.userId, contactId));
  }

  /** Removing the primary promotes the oldest remaining contact so a customer with contacts always has one primary. */
  async remove(p: AuthPrincipal, contactId: string, ctx: ClientContext): Promise<void> {
    await this.ds.transaction(async (m) => {
      const customerId = await this.ctxSvc.customerId(p, m, { lock: true });
      const cur = await this.owned(m, p.userId, contactId);
      await m.query(`UPDATE emergency_contacts SET is_primary = false, deleted_at = now() WHERE id = $1 AND user_id = $2`, [contactId, p.userId]);
      if (cur.is_primary) {
        returnedRows(await m.query(
          `UPDATE emergency_contacts SET is_primary = true WHERE id = (SELECT id FROM emergency_contacts WHERE user_id = $1 AND deleted_at IS NULL ORDER BY created_at, id LIMIT 1) RETURNING id`, [p.userId]));
      }
      await this.audit.record(m, { action: 'customer.emergency_contact.removed', actorUserId: p.userId, actorRoles: ['CUSTOMER'], customerId, entityType: 'emergency_contact', entityId: contactId, after: { wasPrimary: cur.is_primary }, ctx });
    });
  }
}

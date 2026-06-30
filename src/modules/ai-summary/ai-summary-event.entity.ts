import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from "typeorm";

@Entity()
export class AiSummaryEvent {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column()
  workRequirementId!: number;

  @Column()
  recommendationJobId!: string;

  /**
   * Priority inherited from the WorkRequirement: CRITICAL | HIGH | MEDIUM | LOW
   * Determines which Redis priority list this event is routed to.
   */
  @Column({ default: "MEDIUM" })
  priority!: string;

  /**
   * JSON payload: the top-N VendorRecommendation results to be summarised by AI.
   * After processing, a 'summary' field is appended here.
   */
  @Column({ type: "json", nullable: true })
  payload?: any;

  /**
   * Lifecycle: PENDING → PROCESSING → COMPLETED | FAILED
   */
  @Column({ default: "PENDING" })
  status!: string;

  @Column({ type: "integer", default: 0 })
  attempts!: number;

  @Column({ nullable: true })
  error?: string;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}

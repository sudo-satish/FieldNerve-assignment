import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn } from "typeorm";

@Entity()
export class RecommendationJob {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column()
  workRequirementId!: number;

  @Column({ default: "PENDING" })
  status!: string; // 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED'

  @Column({ nullable: true })
  error?: string;

  @Column({ type: "integer", default: 0 })
  attempts!: number;

  @Column({ type: "json", nullable: true })
  results?: any; // Stores Omit<VendorRecommendation, 'documents'>[]

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}

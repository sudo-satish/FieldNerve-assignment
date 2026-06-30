import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn } from "typeorm";

@Entity()
export class WorkRequirement {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  title!: string;

  @Column()
  category!: string;

  @Column()
  location!: string;

  @Column({ type: "float" })
  estimatedValue!: number;

  @Column()
  priority!: string; // 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'

  @Column({ type: "timestamp" })
  expectedStartDate!: Date;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}

import { AppDataSource } from "../../config/db";
import { Vendor } from "./vendor.entity";

export class VendorService {
  private vendorRepository = AppDataSource.getRepository(Vendor);

  async getAll(): Promise<Vendor[]> {
    return this.vendorRepository.find();
  }

  async getById(id: number): Promise<Vendor | null> {
    return this.vendorRepository.findOneBy({ id });
  }

  async getByEmail(contactEmail: string): Promise<Vendor | null> {
    return this.vendorRepository.findOneBy({ contactEmail });
  }

  async create(data: Partial<Vendor>): Promise<Vendor> {
    const vendor = this.vendorRepository.create(data);
    return this.vendorRepository.save(vendor);
  }

  async update(vendor: Vendor, data: Partial<Vendor>): Promise<Vendor> {
    this.vendorRepository.merge(vendor, data);
    return this.vendorRepository.save(vendor);
  }

  async delete(vendor: Vendor): Promise<Vendor> {
    return this.vendorRepository.remove(vendor);
  }
}

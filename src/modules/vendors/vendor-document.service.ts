import { AppDataSource } from "../../config/db";
import { VendorDocument } from "./vendor-document.entity";

export class VendorDocumentService {
  private docRepository = AppDataSource.getRepository(VendorDocument);

  async getAllByVendorId(vendorId: number): Promise<VendorDocument[]> {
    return this.docRepository.findBy({ vendorId });
  }

  async getById(id: number): Promise<VendorDocument | null> {
    return this.docRepository.findOneBy({ id });
  }

  async create(vendorId: number, data: Partial<VendorDocument>): Promise<VendorDocument> {
    const doc = this.docRepository.create({ ...data, vendorId });
    return this.docRepository.save(doc);
  }

  async update(doc: VendorDocument, data: Partial<VendorDocument>): Promise<VendorDocument> {
    this.docRepository.merge(doc, data);
    return this.docRepository.save(doc);
  }

  async delete(doc: VendorDocument): Promise<VendorDocument> {
    return this.docRepository.remove(doc);
  }
}

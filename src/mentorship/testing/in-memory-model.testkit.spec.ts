import { Types } from 'mongoose';
import { InMemoryModel } from './in-memory-model.testkit';

describe('InMemoryModel testkit', () => {
  it('matches equality, comparison, $in, $or and dotted paths', async () => {
    const m = new InMemoryModel();
    await m.create([
      { a: 1, b: 'x', n: { k: 5 }, when: new Date('2026-01-01') },
      { a: 2, b: 'y', n: { k: 7 }, when: new Date('2026-02-01') },
      { a: 3, b: 'x', n: { k: 9 } },
    ]);
    expect(await m.countDocuments({ b: 'x' })).toBe(2);
    expect(await m.countDocuments({ a: { $in: [1, 2] } })).toBe(2);
    expect(await m.countDocuments({ 'n.k': { $gte: 7 } })).toBe(2);
    expect(await m.countDocuments({ $or: [{ a: 1 }, { a: 3 }] })).toBe(2);
    expect(await m.countDocuments({ when: { $lte: new Date('2026-01-15') } })).toBe(1);
    expect(await m.countDocuments({ when: { $exists: false } })).toBe(1);
  });

  it('compares ObjectIds and their hex strings as equal', async () => {
    const m = new InMemoryModel();
    const id = new Types.ObjectId();
    await m.create({ _id: id, v: 1 });
    expect(await m.findOne({ _id: id.toHexString() })).not.toBeNull();
  });

  it('sorts, skips and limits', async () => {
    const m = new InMemoryModel();
    await m.create([{ s: 3 }, { s: 1 }, { s: 2 }]);
    const rows = await m.find({}).sort({ s: 1 }).skip(1).limit(1);
    expect(rows.map((r) => r.s)).toEqual([2]);
  });

  it('applies $set, $inc, $push, $unset and $setOnInsert only on insert', async () => {
    const m = new InMemoryModel();
    const first = await m.findOneAndUpdate(
      { key: 'k' },
      { $setOnInsert: { seeded: true }, $inc: { n: 1 }, $push: { tags: 't' } },
      { new: true, upsert: true },
    );
    expect(first).toMatchObject({ key: 'k', seeded: true, n: 1, tags: ['t'] });
    const second = await m.findOneAndUpdate(
      { key: 'k' },
      { $setOnInsert: { seeded: false }, $inc: { n: 2 }, $set: { x: 1 }, $unset: { tags: '' } },
      { new: true, upsert: true },
    );
    expect(second).toMatchObject({ seeded: true, n: 3, x: 1 });
    expect(second).not.toHaveProperty('tags');
    expect(m.docs).toHaveLength(1);
  });

  it('returns the pre-image unless new/returnDocument=after is requested', async () => {
    const m = new InMemoryModel();
    await m.create({ k: 1, n: 1 });
    const before = await m.findOneAndUpdate({ k: 1 }, { $inc: { n: 1 } });
    expect(before?.n).toBe(1);
    const after = await m.findOneAndUpdate({ k: 1 }, { $inc: { n: 1 } }, { returnDocument: 'after' });
    expect(after?.n).toBe(3);
  });

  it('findOneAndUpdate honours the sort option when choosing which document to claim', async () => {
    const m = new InMemoryModel();
    await m.create([{ k: 'late', due: 3 }, { k: 'early', due: 1 }, { k: 'mid', due: 2 }]);
    const claimed = await m.findOneAndUpdate({}, { $set: { taken: true } }, { new: true, sort: { due: 1 } });
    expect(claimed?.k).toBe('early');
  });

  it('raises E11000 for unique and honours partial unique indexes', async () => {
    const m = new InMemoryModel({
      unique: [
        { fields: ['a', 'b'] },
        { fields: ['open'], partial: (d) => typeof d.open === 'string' },
      ],
    });
    await m.create({ a: 1, b: 1, open: 'x' });
    await expect(m.create({ a: 1, b: 1 })).rejects.toMatchObject({ code: 11000 });
    await expect(m.create({ a: 2, b: 2, open: 'x' })).rejects.toMatchObject({ code: 11000 });
    await expect(m.create({ a: 3, b: 3 })).resolves.toBeDefined();
    await expect(m.create({ a: 4, b: 4 })).resolves.toBeDefined();
  });

  it('does not leak stored documents: mutating a result leaves the store intact', async () => {
    const m = new InMemoryModel();
    await m.create({ k: 1, nested: { v: 1 } });
    const got = await m.findOne({ k: 1 });
    (got as { nested: { v: number } }).nested.v = 99;
    expect((await m.findOne({ k: 1 }))?.nested.v).toBe(1);
  });

  it('rejects unsupported operators loudly instead of mis-matching silently', async () => {
    const m = new InMemoryModel();
    await m.create({ k: 1 });
    await expect(m.find({ k: { $regex: 'x' } })).rejects.toThrow(/does not support operator/);
  });

  it('updateMany and deleteMany report counts', async () => {
    const m = new InMemoryModel();
    await m.create([{ g: 1 }, { g: 1 }, { g: 2 }]);
    expect(await m.updateMany({ g: 1 }, { $set: { done: true } })).toMatchObject({ modifiedCount: 2 });
    expect(await m.deleteMany({ done: true })).toEqual({ deletedCount: 2 });
    expect(m.docs).toHaveLength(1);
  });
});

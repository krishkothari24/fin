import { randomUUID } from "node:crypto";
import { Banks } from "./banks";
import type { ImportConnection, Member, Registry } from "./registry";
import type { PlaidService } from "../plaid/plaid.service";

function fixture() {
  const owner: Member = {
    id: randomUUID(), session: randomUUID(), can_link: true, planning: false, deleting: false, imported_at: null,
  };
  const items: ImportConnection[] = Array.from({ length: 6 }, (_, i) => ({
    id: randomUUID(), item: "item-"+i, kind: "bank", created: new Date().toISOString(),
    grant: {
      accessToken: "access-production-fixture-"+i, linkUser: "fixture", days: 730,
      pins: [{provider:"selected-"+i,local:randomUUID(),type:"depository",subtype:"checking"}],
    },
  }));
  const store = {
    options: {macCount:6,realm:"production"},
    migrationDue: (m:Member) => m.id === owner.id && !m.imported_at,
    importMac: jest.fn(), reserveSlot: jest.fn(),
  };
  const plaid = {
    verifyExistingItem: jest.fn().mockResolvedValue(undefined),
    getAccounts: jest.fn(async (token:string) => [{
      account_id:"selected-"+token.slice(-1), type:"depository",subtype:"checking",
      balances:{iso_currency_code:"USD"},
    }]),
    exchangePublicToken: jest.fn(), mobileLink: jest.fn(), removeItem: jest.fn(),
  };
  const banks = new Banks(store as unknown as Registry, plaid as unknown as PlaidService, {liabilities:false,recurring:false});
  return {banks,owner,items,store,plaid};
}

it("transfers six existing Items with their account IDs without opening Link, exchanging or reserving slots",async()=>{
  const {banks,owner,items,store,plaid}=fixture();
  const original=structuredClone(items);
  await expect(banks.importMac(owner,"fixture",items)).resolves.toEqual({transferred:6});
  expect(store.importMac).toHaveBeenCalledWith(owner,"fixture",original);
  expect(plaid.verifyExistingItem).toHaveBeenCalledTimes(6);
  for(const method of [plaid.mobileLink,plaid.exchangePublicToken,plaid.removeItem,store.reserveSlot])
    expect(method).not.toHaveBeenCalled();
});

it("rejects another user, incomplete sets and changed accounts before saving anything",async()=>{
  const {banks,owner,items,store,plaid}=fixture();
  await expect(banks.importMac({...owner,id:randomUUID()},"fixture",items)).rejects.toThrow();
  await expect(banks.importMac(owner,"fixture",items.slice(1))).rejects.toThrow();
  expect(plaid.verifyExistingItem).not.toHaveBeenCalled();
  items[4].grant.pins[0].provider="different";
  await expect(banks.importMac(owner,"fixture",items)).rejects.toThrow();
  expect(store.importMac).not.toHaveBeenCalled();
  expect(plaid.removeItem).not.toHaveBeenCalled();
});

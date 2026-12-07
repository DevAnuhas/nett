import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { saveMerchantLogoSourceAction } from '@/lib/actions/merchant-logos';

export function PublicMerchantSourceForm() {
  return (
    <details className="rounded-lg border bg-card p-4">
      <summary className="font-medium">Add or update a public merchant source</summary>
      <form action={saveMerchantLogoSourceAction} className="mt-3 grid gap-3">
        <label htmlFor="merchant-name">Merchant name</label>
        <Input id="merchant-name" name="merchantKey" maxLength={160} required />
        <label htmlFor="merchant-site">Verified website URL</label>
        <Input id="merchant-site" name="website" type="url" maxLength={2048} required />
        <label htmlFor="site-asset-hosts">Website asset hosts, separated by commas</label>
        <Input id="site-asset-hosts" name="websiteAssetHosts" />
        <fieldset className="grid gap-3">
          <legend className="mb-2 font-medium">App Store artwork</legend>
          <label htmlFor="merchant-app-id">App Store ID</label>
          <Input id="merchant-app-id" name="appId" type="number" min={1} step={1} />
          <label htmlFor="merchant-seller">Verified seller name</label>
          <Input id="merchant-seller" name="seller" maxLength={160} />
          <label htmlFor="store-asset-hosts">App Store artwork hosts, separated by commas</label>
          <Input id="store-asset-hosts" name="storeAssetHosts" />
          <label htmlFor="artwork-permission">Permission to copy and display the artwork</label>
          <Input id="artwork-permission" name="permission" maxLength={280} />
        </fieldset>
        <Button type="submit" className="justify-self-start">
          Save public source
        </Button>
      </form>
    </details>
  );
}

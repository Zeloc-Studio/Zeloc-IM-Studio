import agilent from './assets/brands/agilent.png?inline';
import keithley from './assets/brands/keithley.png?inline';
import siglent from './assets/brands/siglent.png?inline';
import { devicePhotoLimit, devicePhotoPattern } from './devicePhoto';

const logos = new Map([
  ['agilent', { id: 'agilent', image: agilent }],
  ['keithley', { id: 'keithley', image: keithley }],
  ['siglent', { id: 'siglent', image: siglent }],
]);

export function BrandLogo({ vendor, photo }: { vendor: string; photo?: string }) {
  const logo = logos.get(vendor.trim().toLowerCase().split(/\s+/)[0]);
  if (photo && photo.length <= devicePhotoLimit && devicePhotoPattern.test(photo)) {
    return <span className="brand-logo device-photo" data-brand="photo" aria-hidden="true"><img src={photo} alt="" /></span>;
  }
  return (
    <span className="brand-logo" data-brand={logo?.id ?? 'generic'} aria-hidden="true">
      {logo ? <img src={logo.image} alt="" /> : <span>{vendor.trim().slice(0, 2).toUpperCase()}</span>}
    </span>
  );
}

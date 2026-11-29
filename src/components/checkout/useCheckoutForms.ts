'use client';

import { useState } from 'react';

/** What the customer types on the pickup details step. */
export function usePickupForm() {
  const [date, setDate] = useState('');
  const [dateTouched, setDateTouched] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [locationId, setLocationId] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [email, setEmail] = useState('');
  return {
    date, setDate, dateTouched, setDateTouched, now, setNow, locationId, setLocationId,
    name, setName, phone, setPhone, phoneTouched, setPhoneTouched, email, setEmail,
  };
}

/** What the customer types on the delivery details step. */
export function useDeliveryForm() {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [email, setEmail] = useState('');
  const [addressLine1, setAddressLine1] = useState('');
  const [addressLine2, setAddressLine2] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [zip, setZip] = useState('');
  return {
    name, setName, phone, setPhone, phoneTouched, setPhoneTouched, email, setEmail,
    addressLine1, setAddressLine1, addressLine2, setAddressLine2, city, setCity, state, setState, zip, setZip,
  };
}

export type PickupForm = ReturnType<typeof usePickupForm>;
export type DeliveryForm = ReturnType<typeof useDeliveryForm>;

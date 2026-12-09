<!--
SPDX-FileCopyrightText: Contributors to the Gardener project
SPDX-FileCopyrightText: 2026 IronCore contributors
SPDX-License-Identifier: Apache-2.0
-->
<template>
  <!-- GNewShoot card composition and GNewShootDetails field/validation conventions. -->
  <v-container
    fluid
    class="pa-6"
  >
    <v-card class="mb-4">
      <g-toolbar title="Machine Details" />
      <v-card-text>
        <v-row>
          <v-col
            cols="12"
            md="6"
          >
            <v-text-field
              v-model="v$.name.$model"
              label="Machine name"
              color="primary"
              variant="underlined"
              :counter="63"
              :disabled="disabled"
              :error-messages="getErrorMessages(v$.name)"
              hint="Lowercase letters, numbers and hyphens; start and end with a letter or number"
              persistent-hint
              @blur="v$.name.$touch()"
            />
          </v-col>
          <v-col
            cols="12"
            md="6"
          >
            <v-text-field
              :model-value="machine.metadata?.namespace"
              label="Authorized namespace"
              readonly
              variant="underlined"
              hint="Fixed by the selected Local namespace; validated by the backend"
              persistent-hint
            />
          </v-col>
        </v-row>
      </v-card-text>
    </v-card>
    <v-card class="mb-4">
      <g-toolbar title="Compute" />
      <v-card-text>
        <v-row>
          <v-col
            cols="12"
            md="6"
          >
            <v-text-field
              :model-value="machine.spec?.machineClassRef?.name"
              label="MachineClass"
              readonly
              variant="underlined"
              hint="Supported Local profile: t3-small"
              persistent-hint
            />
          </v-col>
          <v-col
            cols="12"
            md="6"
          >
            <v-text-field
              :model-value="machine.spec?.machinePoolRef?.name"
              label="MachinePool"
              readonly
              variant="underlined"
              hint="Supported Local profile: ironcore-in-a-box-control-plane"
              persistent-hint
            />
          </v-col>
        </v-row>
      </v-card-text>
    </v-card>
    <v-card>
      <g-toolbar title="Boot and Storage" />
      <v-card-text>
        <v-text-field
          :model-value="rootDisk?.localDisk?.image"
          label="Boot image"
          readonly
          variant="underlined"
          hint="Fixed image from the verified Local creation profile; boot availability is unverified"
          persistent-hint
        />
        <v-text-field
          :model-value="rootDisk?.name"
          label="Local root disk"
          readonly
          variant="underlined"
          hint="Supported profile: rootdisk with an image-backed localDisk; no Volume resource"
          persistent-hint
        />
        <p class="mt-4 text-body-medium">
          Class, pool, image and disk configuration are fixed for this creation profile. YAML changes are retained; unsupported configurations fail backend validation. No networking or guest access is configured.
        </p>
      </v-card-text>
    </v-card>
  </v-container>
</template>
<script setup>
import { computed } from 'vue'
import { useVuelidate } from '@vuelidate/core'
import {
  required,
  maxLength,
} from '@vuelidate/validators'

import GToolbar from '@/components/GToolbar.vue'

import {
  withFieldName,
  lowerCaseAlphaNumHyphen,
  noStartEndHyphen,
} from '@/utils/validators'
import { getErrorMessages } from '@/utils'

const props = defineProps({ machine: { type: Object, required: true }, disabled: Boolean })
const emit = defineEmits(['update:name'])
const name = computed({ get: () => props.machine.metadata?.name, set: value => emit('update:name', value) })
const rootDisk = computed(() => Array.isArray(props.machine.spec?.volumes) ? props.machine.spec.volumes[0] : undefined)
const v$ = useVuelidate({ name: withFieldName('Machine name', { required, maxLength: maxLength(63), lowerCaseAlphaNumHyphen, noStartEndHyphen }) }, { name })
</script>

import React, { useState, useRef } from 'react';
import { StyleSheet, Text, View, TouchableOpacity, Alert, Animated } from 'react-native';
import * as Haptics from 'expo-haptics';

interface SosButtonProps {
  onTriggered: () => void;
}

export default function SosButton({ onTriggered }: SosButtonProps) {
  const [holding, setHolding] = useState(false);
  const progressAnim = useRef(new Animated.Value(0)).current;
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const startHold = () => {
    setHolding(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});

    Animated.timing(progressAnim, {
      toValue: 1,
      duration: 3000,
      useNativeDriver: false,
    }).start();

    holdTimer.current = setTimeout(() => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      setHolding(false);
      progressAnim.setValue(0);
      onTriggered();
    }, 3000);
  };

  const cancelHold = () => {
    if (holdTimer.current) {
      clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
    setHolding(false);
    Animated.timing(progressAnim, {
      toValue: 0,
      duration: 150,
      useNativeDriver: false,
    }).start();
  };

  const handleTap = () => {
    Alert.alert(
      "Emergency SOS",
      "Are you sure you want to trigger an emergency alert to your family?",
      [
        { text: "Cancel", style: "cancel" },
        { 
          text: "Yes, Need Help", 
          style: "destructive",
          onPress: () => {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
            onTriggered();
          }
        }
      ]
    );
  };

  const widthInterpolate = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
  });

  return (
    <TouchableOpacity
      style={styles.sosButton}
      activeOpacity={0.85}
      onPressIn={startHold}
      onPressOut={cancelHold}
      onPress={handleTap}
      accessibilityLabel="Emergency SOS button. Press and hold for 3 seconds to alert your family immediately."
      accessibilityRole="button"
    >
      {holding && (
        <Animated.View style={[styles.progressOverlay, { width: widthInterpolate }]} />
      )}
      <View style={styles.buttonContent}>
        <Text style={styles.sosIcon}>🚨</Text>
        <Text style={styles.sosText}>
          {holding ? "HOLD (3s)..." : "NEED HELP"}
        </Text>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  sosButton: {
    flex: 1,
    height: 72,
    backgroundColor: '#DC2626',
    borderRadius: 36,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#DC2626',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 6,
  },
  progressOverlay: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: '#991B1B',
  },
  buttonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  sosIcon: {
    fontSize: 28,
    marginRight: 8,
  },
  sosText: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 1,
  },
});

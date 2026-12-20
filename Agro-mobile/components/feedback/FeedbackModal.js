import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import colors from "../../assets/Theme/colors";
import AsyncStorage from "../../utils/AsyncStorage";
import { reportApiFailure } from "../../utils/session";
import { sendFeedbackApi } from "../../apis/FeedbackApi";

// Must match FEEDBACK_CATEGORIES in Agro-backend/api/models/feedback.js
const CATEGORIES = [
  "Ασφάλεια παιδιών",
  "Ανάρμοστο περιεχόμενο ή χρήστης",
  "Τεχνικό πρόβλημα",
  "Πρόταση ή σχόλιο",
];

const FeedbackModal = ({ visible, onClose }) => {
  const [category, setCategory] = useState(null);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);

  const canSend = category !== null && message.trim() !== "" && !sending;

  const close = () => {
    setCategory(null);
    setMessage("");
    onClose();
  };

  const send = async () => {
    setSending(true);
    try {
      const token = await AsyncStorage.getItem("userToken");
      const response = await sendFeedbackApi(
        { category, message: message.trim() },
        token
      );

      if (response.ok) {
        Alert.alert(
          "Ευχαριστούμε",
          "Το μήνυμά σας στάλθηκε και θα εξεταστεί από την ομάδα μας.",
          [{ text: "OK", onPress: close }]
        );
      } else if (response.status === 401 || response.status === 403) {
        close();
        reportApiFailure(response.status);
      } else {
        Alert.alert("Η αποστολή απέτυχε", "Δοκιμάστε ξανά σε λίγο.");
      }
    } catch (error) {
      reportApiFailure(undefined);
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={close}
    >
      <KeyboardAvoidingView behavior="padding" style={styles.overlay}>
        <View style={styles.sheet}>
          <ScrollView keyboardShouldPersistTaps="handled">
            <Text style={styles.title}>Αναφορά / Σχόλια</Text>
            <Text style={styles.subtitle}>
              Αναφέρετε ένα πρόβλημα, έναν χρήστη ή ακατάλληλο περιεχόμενο. Αν
              κάποιο παιδί κινδυνεύει άμεσα, καλέστε το 100 ή το 112.
            </Text>

            {CATEGORIES.map((item) => (
              <TouchableOpacity
                key={item}
                style={styles.option}
                onPress={() => setCategory(item)}
                accessibilityRole="radio"
                accessibilityState={{ checked: category === item }}
              >
                <Ionicons
                  name={
                    category === item ? "radio-button-on" : "radio-button-off"
                  }
                  size={22}
                  color={colors.Main[500]}
                />
                <Text style={styles.optionText}>{item}</Text>
              </TouchableOpacity>
            ))}

            <TextInput
              style={styles.input}
              placeholder="Περιγράψτε τι συνέβη"
              placeholderTextColor="gray"
              value={message}
              onChangeText={setMessage}
              maxLength={2000}
              multiline
              textAlignVertical="top"
            />

            <View style={styles.buttons}>
              <TouchableOpacity
                style={[styles.button, styles.cancelButton]}
                onPress={close}
                disabled={sending}
              >
                <Text style={styles.cancelText}>Επιστροφή</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.button,
                  styles.sendButton,
                  !canSend && styles.disabledButton,
                ]}
                onPress={send}
                disabled={!canSend}
              >
                {sending ? (
                  <ActivityIndicator color="white" />
                ) : (
                  <Text style={styles.sendText}>Αποστολή</Text>
                )}
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.4)",
  },
  sheet: {
    maxHeight: "90%",
    width: "100%",
    maxWidth: 600,
    alignSelf: "center",
    backgroundColor: "white",
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 40,
  },
  title: {
    fontSize: 20,
    fontWeight: "600",
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 15,
    lineHeight: 21,
    color: "#4b5563",
    marginBottom: 12,
  },
  option: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
  },
  optionText: {
    fontSize: 16,
    marginLeft: 10,
    flexShrink: 1,
  },
  input: {
    minHeight: 110,
    maxHeight: 180,
    marginTop: 12,
    padding: 14,
    fontSize: 16,
    borderWidth: 1,
    borderColor: "lightgray",
    borderRadius: 12,
    backgroundColor: "#fafafa",
  },
  buttons: {
    flexDirection: "row",
    gap: 12,
    marginTop: 20,
  },
  button: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.Main[500],
  },
  cancelButton: {
    backgroundColor: "white",
  },
  sendButton: {
    backgroundColor: colors.Main[500],
  },
  disabledButton: {
    opacity: 0.5,
  },
  cancelText: {
    fontSize: 16,
    color: colors.Main[500],
  },
  sendText: {
    fontSize: 16,
    fontWeight: "600",
    color: "white",
  },
});

export default FeedbackModal;
